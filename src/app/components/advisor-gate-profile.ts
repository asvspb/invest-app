/**
 * @fileoverview Pure builders for advisor gate inputs (split from useAdvisorGates.ts
 * to keep the composable under the file-size limit).
 */

import { ASSET_ORDER } from "@shared/advisor-portfolio";
import type { AdvisorInputs, AdvisorReinvestConfig, Allocation } from "@shared/advisor-types";
import {
  DEFAULT_MU_INPUTS,
  buildExpectedReturns,
  muInputsFor,
  riskFreeForwardNet,
} from "@shared/portfolio-mu";
import { maxOverCappedSimplex } from "@shared/portfolio-optimizer";
import { effectiveMuVectorForProfile } from "@shared/portfolio-tax-bridge";
import { boundsVectors } from "@shared/portfolio-presets";
import { computeOptimizerReturnTarget, deriveRiskProfile } from "@shared/portfolio-profile";
import {
  DURATIONS,
  DURATION_SAFETY,
  RATE_SHOCK_STEP,
} from "@shared/portfolio-gates-run";
import { buildStressLossRows } from "@shared/portfolio-stress";
import type { AllocationConstraints } from "@shared/portfolio-allocation";
import type { MaxYieldOptions } from "@shared/advisor-portfolio";
import type { RiskProfileInput, Weights } from "@shared/portfolio-types";

const ADVISOR_TAX = 0.13;
const ADVISOR_FEE_DRAG = 0.003;

export const weightsOf = (allocation: Allocation): Weights => {
  const weights = {} as Weights;
  for (const id of ASSET_ORDER) weights[id] = (allocation[id] ?? 0) / 100;
  return weights;
};

export function buildProfile(input: AdvisorInputs): RiskProfileInput {
  return {
    capitalRub: input.capitalRub,
    externalCushionRub: input.externalCushionRub,
    horizonYears: input.horizonYears,
    annualNetWithdrawalRub: input.annualNetWithdrawalRub,
    preserveMode: input.preserveMode,
    // Режим "target": терминальная цель = IRR-якорь требуемой доходности.
    // В real/nominal цель не передаём — там режим задаёт её сам (инфляция/номинал).
    ...(input.preserveMode === "target"
      ? { targetTerminalCapitalRub: Math.max(0, input.targetCapitalRub) }
      : {}),
    expectedInflation: DEFAULT_MU_INPUTS.piRub,
    effectiveTaxRate: ADVISOR_TAX,
    feeDrag: ADVISOR_FEE_DRAG,
    dTolerance: Math.abs(input.stopPercent) / 100,
    dBuffer: 0.02,
    asOfDate: new Date().toISOString().slice(0, 10),
    maxDurationYears: 4,
    maxFxShare: 0.3,
    maxSingleFactorCvarShare: 0.45,
    maxEquityCvarShare: 0.35,
    // TD-41: налоговый контур ИИС-3/льготы вкладов в гейтах и Min-CVaR.
    iisRub: Math.max(0, input.iisRub ?? 0),
    ...(input.iisOpenYear !== undefined ? { iisOpenYear: input.iisOpenYear } : {}),
    maxKeyRatePercent: Math.max(0, input.maxKeyRateOfYearPercent),
  };
}

/** Max-yield options with the real advisor profile for dTest derivation. */
export function maxYieldOptionsFor(inputs: AdvisorInputs): MaxYieldOptions {
  return { profile: buildProfile(inputs), keyRatePercent: inputs.keyRatePercent };
}

/** Same duration/return constraints the CVaR optimizer was solved under. */
export function buildCvarConstraints(
  profile: RiskProfileInput,
  keyRatePercent: number,
  reinvest?: AdvisorReinvestConfig,
): AllocationConstraints {
  const muInputs = muInputsFor({
    horizonYears: profile.horizonYears,
    piRub: profile.expectedInflation,
    keyRatePercent,
    reinvest,
  });
  const mu = buildExpectedReturns(muInputs);
  const muEff = effectiveMuVectorForProfile(profile, mu, keyRatePercent);
  const riskFreeNet = riskFreeForwardNet(muInputs);
  const maxFeasibleEff = maxOverCappedSimplex(muEff, boundsVectors());
  const derived = deriveRiskProfile(profile, riskFreeNet, maxFeasibleEff);
  const rOptTarget = computeOptimizerReturnTarget(
    profile, derived, riskFreeNet, maxFeasibleEff,
  );
  const dMax = (DURATION_SAFETY * derived.dTest) / RATE_SHOCK_STEP;
  return {
    bounds: boundsVectors(),
    durations: DURATIONS,
    dMax,
    muNet: muEff,
    rReqNetNom: rOptTarget,
    maxFxShare: profile.maxFxShare,
    almFloor: derived.almLiquidityFloor,
    stressLossRows: buildStressLossRows(),
    stressDTest: derived.dTest,
  };
}
