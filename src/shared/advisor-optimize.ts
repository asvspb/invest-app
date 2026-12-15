/**
 * @fileoverview Max-yield / min-risk advisor presets on the canonical G5 stress set
 * (TD-42, Batch 2 §2B.2). Pure functions, no DOM.
 */

import { ASSET_ORDER } from "./advisor-order";
import type { Allocation } from "./advisor-types";
import { DEFAULT_MU_INPUTS, muInputsFor, riskFreeForwardNet, type MuByClass } from "./portfolio-mu";
import { deriveRiskProfile } from "./portfolio-profile";
import { runCalibratedStress } from "./portfolio-stress";
import type { RiskProfileInput, Weights } from "./portfolio-types";

// Границы max-yield: полы по ЗО/золоту, лимиты ФДМ и корпоратов.
const MAX_YIELD_MM_MIN = 5, MAX_YIELD_REPL_FLOOR = 15, MAX_YIELD_GOLD_FLOOR = 7;
const MAX_YIELD_CORP_CAP = 30, MAX_YIELD_OFZ_CAP = 60, MAX_YIELD_STEP = 5;
const MAX_YIELD_BUDGET = 100 - MAX_YIELD_MM_MIN - MAX_YIELD_REPL_FLOOR - MAX_YIELD_GOLD_FLOOR;
const DEFAULT_OPTIMIZE_KEY_RATE = 14;
const DEFAULT_OPTIMIZE_CAPITAL = 5_000_000;
const DEFAULT_OPTIMIZE_HORIZON = 4;
const DEFAULT_D_BUFFER = 0.02;
const MAX_EQUITY_HARD_CAP = 30;

export interface MaxYieldOptions { dTest?: number; profile?: RiskProfileInput; keyRatePercent?: number; }
const roundToStep = (value: number, step: number): number => Math.round(value / step) * step;
/** Брутто-доходность портфеля по μ, % годовых (доли — в процентах, μ — доля). */
function weightedGross(allocation: Allocation, mu: MuByClass): number {
  let sum = 0;
  for (const id of ASSET_ORDER) sum += (allocation[id] ?? 0) * mu[id].muGross;
  return sum;
}
/** Мин. риск: без акций, максимум ликвидности, вклады в пределах АСВ. */
export function optimizeMinRisk(): Allocation {
  return { money_market: 50, ofz_pd_ladder: 25, corporate_bonds: 5,
    replacement_bonds: 5, gold: 10, index_equities: 0, bank_deposits: 5 };
}
function defaultMaxYieldProfile(stopPercent: number): RiskProfileInput {
  return {
    capitalRub: DEFAULT_OPTIMIZE_CAPITAL,
    externalCushionRub: 0,
    horizonYears: DEFAULT_OPTIMIZE_HORIZON,
    annualNetWithdrawalRub: 0,
    preserveMode: "real",
    expectedInflation: DEFAULT_MU_INPUTS.piRub,
    effectiveTaxRate: 0.13,
    feeDrag: 0.003,
    dTolerance: Math.abs(stopPercent) / 100,
    dBuffer: DEFAULT_D_BUFFER,
    asOfDate: DEFAULT_MU_INPUTS.asOfDate,
    maxDurationYears: 4,
    maxFxShare: 0.3,
    maxSingleFactorCvarShare: 0.45,
    maxEquityCvarShare: 0.35,
  };
}
function resolveDTest(
  stopPercent: number,
  options?: number | MaxYieldOptions,
): number {
  if (typeof options === "number") return Math.max(0, options);
  if (options?.dTest !== undefined) return Math.max(0, options.dTest);
  const profile = options?.profile ?? defaultMaxYieldProfile(stopPercent);
  const muInputs = muInputsFor({
    horizonYears: profile.horizonYears,
    piRub: profile.expectedInflation,
    keyRatePercent: options?.keyRatePercent ?? DEFAULT_OPTIMIZE_KEY_RATE,
  });
  return deriveRiskProfile(profile, riskFreeForwardNet(muInputs), 1).dTest;
}
/**
 * Максимум доходности СТРОГО внутри канонического G5-стресса (SHOCK_SCENARIOS).
 * Акции по умолчанию запрещены (`maxEquityShare = 0`).
 */
export function optimizeMaxYield(
  stopPercent: number,
  mu?: MuByClass,
  maxEquityShare = 0,
  options?: number | MaxYieldOptions,
): Allocation {
  const dTest = resolveDTest(stopPercent, options);
  const maxEq = Math.min(MAX_EQUITY_HARD_CAP, Math.max(0, roundToStep(maxEquityShare, MAX_YIELD_STEP)));
  let best: { allocation: Allocation; score: number; worstLoss: number } | null = null;

  for (let eq = 0; eq <= maxEq; eq += MAX_YIELD_STEP) {
    for (let mmExtra = 0; mmExtra <= MAX_YIELD_BUDGET - eq; mmExtra += MAX_YIELD_STEP) {
      const bondPool = MAX_YIELD_BUDGET - eq - mmExtra;
      for (let corp = 0; corp <= Math.min(MAX_YIELD_CORP_CAP, bondPool); corp += MAX_YIELD_STEP) {
        const ofz = bondPool - corp;
        if (ofz > MAX_YIELD_OFZ_CAP) continue;
        const candidate: Allocation = {
          money_market: MAX_YIELD_MM_MIN + mmExtra,
          bank_deposits: 0,
          ofz_pd_ladder: ofz,
          corporate_bonds: corp,
          replacement_bonds: MAX_YIELD_REPL_FLOOR,
          gold: MAX_YIELD_GOLD_FLOOR,
          index_equities: eq,
        };
        const fractions = {} as Weights;
        for (const id of ASSET_ORDER) fractions[id] = (candidate[id] ?? 0) / 100;
        const worstLoss = runCalibratedStress(fractions).worstLoss;
        if (worstLoss > dTest + 1e-12) continue;
        const score = mu
          ? weightedGross(candidate, mu)
          : corp * 1.01 + ofz * 1.0 + eq * 1.02;
        const better = best === null
          || score > best.score + 1e-9
          || (Math.abs(score - best.score) <= 1e-9 && worstLoss < best.worstLoss);
        if (better) best = { allocation: candidate, score, worstLoss };
      }
    }
  }

  return best === null ? optimizeMinRisk() : best.allocation;
}
