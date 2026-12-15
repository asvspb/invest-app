/**
 * @fileoverview Canonical risk profile: required return, risk capacity, feasibility,
 * and ALM contour split. Pure functions; losses are non-negative fractions.
 */

import type {
  AlmContours,
  Feasibility,
  RequiredReturnResult,
  RiskProfileDerived,
  RiskProfileInput,
} from "./portfolio-types";

const TARGET_IRR_LOW = -0.5;
const TARGET_IRR_HIGH = 2;
const TARGET_IRR_ITERATIONS = 60;
const MAX_DRAWDOWN = 0.95;
const DEFAULT_CONTOUR_A_YEARS = 2;
const MAX_ALM_LIQUIDITY_FLOOR = 0.65;
const MIN_REAL_SPREAD = 0.02;
const PROFILE_RISK_SLOPE = 0.20;
const TARGET_CAP_EPS = 1e-4;

function finite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function nonNegative(value: number): number {
  return Math.max(0, finite(value));
}

/** Terminal capital target for the selected preservation mode. */
export function resolveTerminalTarget(
  profile: RiskProfileInput,
  horizonYears: number,
): number {
  if (profile.targetTerminalCapitalRub !== undefined) {
    return nonNegative(profile.targetTerminalCapitalRub);
  }
  if (profile.preserveMode === "real") {
    const inflation = finite(profile.expectedInflation);
    return nonNegative(profile.capitalRub) * Math.pow(1 + inflation, horizonYears);
  }
  return nonNegative(profile.capitalRub);
}

function targetIrr(profile: RiskProfileInput, horizonYears: number): number {
  const capital = nonNegative(profile.capitalRub);
  if (capital <= 0 || horizonYears < 1) return 0;

  const withdrawal = nonNegative(profile.annualNetWithdrawalRub);
  const target = resolveTerminalTarget(profile, horizonYears);
  const npv = (rate: number): number => {
    let value = -capital;
    for (let year = 1; year <= horizonYears; year += 1) {
      value += withdrawal / Math.pow(1 + rate, year);
    }
    return value + target / Math.pow(1 + rate, horizonYears);
  };

  const lowValue = npv(TARGET_IRR_LOW);
  const highValue = npv(TARGET_IRR_HIGH);
  if (!Number.isFinite(lowValue) || !Number.isFinite(highValue)) return 0;
  if (highValue > 0) return Number.POSITIVE_INFINITY;
  if (lowValue < 0) return TARGET_IRR_LOW;

  let low = TARGET_IRR_LOW;
  let high = TARGET_IRR_HIGH;
  for (let i = 0; i < TARGET_IRR_ITERATIONS; i += 1) {
    const mid = (low + high) / 2;
    if (npv(mid) > 0) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

/** Required nominal net return and the gross return needed to deliver it. */
export function calcRequiredReturn(profile: RiskProfileInput): RequiredReturnResult {
  const capital = nonNegative(profile.capitalRub);
  if (capital <= 0) {
    return { withdrawalRate: 0, rReqNetNom: 0, rReqGross: 0 };
  }

  const withdrawal = nonNegative(profile.annualNetWithdrawalRub);
  const withdrawalRate = withdrawal / capital;
  const horizon = Math.max(1, Math.floor(finite(profile.horizonYears, 1)));

  let rReqNetNom = 0;
  if (profile.preserveMode === "real") {
    const inflation = finite(profile.expectedInflation);
    rReqNetNom = (1 + withdrawalRate) * (1 + inflation) - 1;
  } else if (profile.preserveMode === "nominal") {
    rReqNetNom = withdrawalRate;
  } else {
    rReqNetNom = targetIrr(profile, horizon);
  }

  const tax = Math.min(0.99, Math.max(0, finite(profile.effectiveTaxRate)));
  const feeDrag = nonNegative(profile.feeDrag);
  return {
    withdrawalRate,
    rReqNetNom,
    rReqGross: rReqNetNom / (1 - tax) + feeDrag,
  };
}

/** Feasibility gate: risk-free / requires risk budget / impossible. */
export function evaluateFeasibility(
  rReqNetNom: number,
  riskFreeNetReturn: number,
  maxFeasibleNetReturn: number,
): Feasibility {
  if (!Number.isFinite(rReqNetNom)) return "INFEASIBLE";
  const required = rReqNetNom;
  const riskFree = finite(riskFreeNetReturn);
  const maxFeasible = finite(maxFeasibleNetReturn);
  if (required <= riskFree + 1e-12) return "ACHIEVABLE_RISK_FREE";
  if (required <= maxFeasible + 1e-12) return "REQUIRES_RISK_BUDGET";
  return "INFEASIBLE";
}

/** Maximum drawdown D such that the portfolio survives on risk-free recovery.
 * `riskFreeNetReturn` must be the net OFZ-curve rate for the remaining horizon
 * `H - 1`, not a spot rate.
 *
 * Timing convention: the shock hits at the start of year 1; the first
 * withdrawal is taken immediately after the shock without growth, then the
 * remaining `H - 1` years grow at `riskFreeNetReturn` and pay withdrawals.
 * In preserveMode === "real" withdrawals are indexed by (1 + π)^year (TD-36);
 * in nominal/target modes they stay nominal.
 */
export function calcRiskCapacity(
  profile: RiskProfileInput,
  riskFreeNetReturn: number,
): number {
  const capital = nonNegative(profile.capitalRub);
  if (capital <= 0) return 0;

  const horizon = Math.max(1, Math.floor(finite(profile.horizonYears, 1)));
  const withdrawal = nonNegative(profile.annualNetWithdrawalRub);
  const recovery = finite(riskFreeNetReturn);
  const target = resolveTerminalTarget(profile, horizon);
  const inflation = profile.preserveMode === "real" ? finite(profile.expectedInflation) : 0;
  const withdrawalAt = (year: number): number =>
    (inflation === 0 ? withdrawal : withdrawal * Math.pow(1 + inflation, year));

  const survives = (drawdown: number): boolean => {
    let wealth = capital * (1 - drawdown) - withdrawalAt(1);
    if (wealth < 0) return false;
    for (let year = 2; year <= horizon; year += 1) {
      wealth = wealth * (1 + recovery) - withdrawalAt(year);
      if (wealth < 0) return false;
    }
    return wealth + 1e-9 >= target;
  };

  if (!survives(0)) return 0;
  if (survives(MAX_DRAWDOWN)) return MAX_DRAWDOWN;

  let low = 0;
  let high = MAX_DRAWDOWN;
  for (let i = 0; i < 60; i += 1) {
    const mid = (low + high) / 2;
    if (survives(mid)) low = mid;
    else high = mid;
  }
  return low;
}

/** Two-contour ALM: Contour A covers near-term withdrawals, B — the rest. */
export function splitAlmContours(
  profile: RiskProfileInput,
  contourAYears = DEFAULT_CONTOUR_A_YEARS,
): AlmContours {
  const capital = nonNegative(profile.capitalRub);
  const withdrawal = nonNegative(profile.annualNetWithdrawalRub);
  const cushion = nonNegative(profile.externalCushionRub);
  const years = Math.max(0, finite(contourAYears, DEFAULT_CONTOUR_A_YEARS));
  const need = Math.max(0, withdrawal * years - cushion);
  const contourARub = Math.min(capital, need);
  const contourBRub = Math.max(0, capital - contourARub);
  return {
    contourARub,
    contourBRub,
    contourAShare: capital > 0 ? contourARub / capital : 0,
    monthsCovered: withdrawal > 0 ? contourARub / (withdrawal / 12) : 0,
    horizon12mRub: Math.min(capital, Math.max(0, withdrawal - cushion)),
  };
}

/** Full derived profile used by the gate panel. */
export function deriveRiskProfile(
  profile: RiskProfileInput,
  riskFreeNetReturn: number,
  maxFeasibleNetReturn: number,
): RiskProfileDerived {
  const required = calcRequiredReturn(profile);
  const capacity = calcRiskCapacity(profile, riskFreeNetReturn);
  const dTolerance = nonNegative(profile.dTolerance);
  const dBuffer = nonNegative(profile.dBuffer);
  const dStop = Math.min(capacity, dTolerance);
  const alm = splitAlmContours(profile);
  const capital = nonNegative(profile.capitalRub);
  const almLiquidityFloor = capital > 0 && alm.horizon12mRub > 0
    ? Math.min(MAX_ALM_LIQUIDITY_FLOOR, alm.horizon12mRub / capital)
    : 0;
  return {
    ...required,
    dCapacity: capacity,
    dStop,
    dTest: Math.max(0, dStop - dBuffer),
    feasibility: evaluateFeasibility(
      required.rReqNetNom,
      riskFreeNetReturn,
      maxFeasibleNetReturn,
    ),
    alm,
    almLiquidityFloor,
  };
}

/**
 * Binding return target for Min-CVaR: reacts to the profile even when risk-free cash
 * exceeds inflation; falls back to r_req when the target is unreachable.
 */
export function computeOptimizerReturnTarget(
  profile: RiskProfileInput,
  derivedRisk: RiskProfileDerived,
  riskFreeNetReturn: number,
  maxFeasibleNetEff: number,
): number {
  if (derivedRisk.rReqNetNom > maxFeasibleNetEff) return derivedRisk.rReqNetNom;
  const riskFreeEff = riskFreeNetReturn - nonNegative(profile.feeDrag);
  const realFloor = (1 + finite(profile.expectedInflation)) * (1 + MIN_REAL_SPREAD) - 1;
  const profileFloor = riskFreeEff + PROFILE_RISK_SLOPE * derivedRisk.dTest;
  // rReq всегда сохраняется: cap применяется только к floors, не к обязательной планке.
  return Math.max(
    derivedRisk.rReqNetNom,
    Math.min(maxFeasibleNetEff - TARGET_CAP_EPS, Math.max(realFloor, profileFloor)),
  );
}
