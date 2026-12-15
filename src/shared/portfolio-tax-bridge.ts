/**
 * @fileoverview Bridge between the canonical gate engine and the 363-ФЗ tax calculator
 * (TD-41, Batch 3 §3.3). Pure functions, no DOM.
 */

import { ASSET_ORDER } from "./advisor-order";
import { calcAdvisorTax } from "./advisor-tax";
import type { Allocation, AdvisorInputs, Iis3TermInput } from "./advisor-types";
import type { MuByClass } from "./portfolio-mu";
import type { RiskProfileInput } from "./portfolio-types";

const PERCENT = 100;
const LINEAR_FALLBACK_EPS = 1e-12;
const KEEP_FACTOR_MAX = 2;

/** Profile-level IIS-3 inputs (optional; defaults keep legacy policies intact). */
export interface ProfileTaxOptions {
  iisRub: number;
  iisOpenYear?: number;
  maxKeyRatePercent: number;
}

export function profileTaxOptions(profile: RiskProfileInput): ProfileTaxOptions {
  return {
    iisRub: Math.max(0, profile.iisRub ?? 0),
    iisOpenYear: profile.iisOpenYear,
    maxKeyRatePercent: Math.max(0, profile.maxKeyRatePercent ?? 0),
  };
}

/** Tax options from AdvisorInputs for the advisor tab pipeline. */
export function taxOptionsFromInputs(inputs: AdvisorInputs): ProfileTaxOptions {
  return {
    iisRub: Math.max(0, inputs.iisRub ?? 0),
    iisOpenYear: inputs.iisOpenYear,
    maxKeyRatePercent: Math.max(0, inputs.maxKeyRateOfYearPercent),
  };
}

function iisTerm(profile: RiskProfileInput, options: ProfileTaxOptions): Iis3TermInput | undefined {
  if (options.iisRub <= 0 || options.iisOpenYear === undefined) return undefined;
  // Каноническая семантика calcAdvisorTax: horizonYears — остаток горизонта плана
  // от базового года asOfDate; льгота ИИС-3 проверяется на закрытии плана.
  return {
    openYear: options.iisOpenYear,
    horizonYears: Math.max(0, Math.floor(profile.horizonYears)),
  };
}

/** Accurate net portfolio return after 363-ФЗ tax and fees (fraction per year). */
export function portfolioNetReturnAfterTaxAndFees(
  weights: Record<string, number>,
  profile: RiskProfileInput,
  mu: MuByClass,
  keyRatePercent: number,
): number {
  const capital = profile.capitalRub;
  if (!(capital > 0)) {
    return ASSET_ORDER.reduce(
      (sum, id) => sum + (weights[id] ?? 0) * (mu[id].muNet - profile.feeDrag),
      0,
    );
  }
  const options = profileTaxOptions(profile);
  const allocation = {} as Allocation;
  for (const id of ASSET_ORDER) allocation[id] = (weights[id] ?? 0) * PERCENT;
  const tax = calcAdvisorTax(
    allocation,
    capital,
    options.maxKeyRatePercent > 0 ? options.maxKeyRatePercent : keyRatePercent,
    mu,
    options.iisRub,
    profile.expectedInflation,
    iisTerm(profile, options),
  );
  return tax.netIncomeRub / capital - profile.feeDrag;
}

/**
 * Linear μ_eff approximation for the LP (Min-CVaR, maxOverCappedSimplex, G7): the
 * accurate-vs-linear ratio at reference weights scales μ_net uniformly, feeDrag on top.
 */
export function effectiveMuVectorForProfile(
  profile: RiskProfileInput,
  mu: MuByClass,
  keyRatePercent: number,
  referenceWeights?: Record<string, number>,
): number[] {
  const equal: Record<string, number> = {};
  for (const id of ASSET_ORDER) equal[id] = 1 / ASSET_ORDER.length;
  const weights = referenceWeights ?? equal;
  // §3.3 (P1): keepFactor считается ДО вычета feeDrag — иначе на referenceWeights
  // Σ w·μ_eff = M·(A−f)/(M−f) − f ≠ A, систематическое смещение f·(A−M)/(M−f).
  const linearPreFee = ASSET_ORDER.reduce(
    (sum, id) => sum + (weights[id] ?? 0) * mu[id].muNet,
    0,
  );
  const accurate = portfolioNetReturnAfterTaxAndFees(weights, profile, mu, keyRatePercent);
  const accuratePreFee = accurate + profile.feeDrag;
  const keepFactor = linearPreFee > LINEAR_FALLBACK_EPS
    ? Math.max(0, Math.min(KEEP_FACTOR_MAX, accuratePreFee / linearPreFee))
    : 1;
  return ASSET_ORDER.map((id) => mu[id].muNet * keepFactor - profile.feeDrag);
}
