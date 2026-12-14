/**
 * @fileoverview Pure builders for advisor gate inputs (split from useAdvisorGates.ts
 * to keep the composable under the file-size limit).
 */

import { ASSET_ORDER } from "@shared/advisor-portfolio";
import type { AdvisorInputs, Allocation } from "@shared/advisor-types";
import { DEFAULT_MU_INPUTS } from "@shared/portfolio-mu";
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
  };
}
