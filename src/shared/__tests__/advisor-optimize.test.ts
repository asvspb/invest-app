import { describe, expect, it } from "vitest";
import { optimizeMaxYield } from "@shared/advisor-optimize";
import { ASSET_ORDER } from "@shared/advisor-order";
import { buildExpectedReturns, muInputsFor, riskFreeForwardNet } from "@shared/portfolio-mu";
import { deriveRiskProfile } from "@shared/portfolio-profile";
import { runCalibratedStress } from "@shared/portfolio-stress";
import type { RiskProfileInput, Weights } from "@shared/portfolio-types";

const mu = buildExpectedReturns(muInputsFor({ horizonYears: 4, piRub: 0.044, keyRatePercent: 14 }));

const weightsOf = (allocation: Record<string, number>): Weights => {
  const weights = {} as Weights;
  for (const id of ASSET_ORDER) weights[id] = (allocation[id] ?? 0) / 100;
  return weights;
};

describe("TD-42: optimizeMaxYield на каноническом G5", () => {
  it("дефолтный профиль 5 млн, H=4, stop=10 % проходит G5 (worstLoss ≤ dTest 6.91 %)", () => {
    const profile: RiskProfileInput = {
      capitalRub: 5_000_000, externalCushionRub: 0, horizonYears: 4,
      annualNetWithdrawalRub: 0, preserveMode: "real", expectedInflation: 0.044,
      effectiveTaxRate: 0.13, feeDrag: 0.003, dTolerance: 0.10, dBuffer: 0.02,
      asOfDate: "2026-12-03", maxDurationYears: 4, maxFxShare: 0.3,
      maxSingleFactorCvarShare: 0.45, maxEquityCvarShare: 0.35,
    };
    const muInputs = muInputsFor({ horizonYears: 4, piRub: 0.044, keyRatePercent: 14 });
    const dTest = deriveRiskProfile(profile, riskFreeForwardNet(muInputs), 1).dTest;
    expect(dTest).toBeCloseTo(0.0691, 3);
    const allocation = optimizeMaxYield(-10, mu, 0, { profile, keyRatePercent: 14 });
    const worst = runCalibratedStress(weightsOf(allocation)).worstLoss;
    expect(worst).toBeLessThanOrEqual(dTest + 1e-9);
    expect(worst).toBeLessThanOrEqual(0.0691);
  });

  it("не использует мягкие поведенческие шоки: худший канонический сценарий ≤ dTest", () => {
    const allocation = optimizeMaxYield(-15, mu);
    const worst = runCalibratedStress(weightsOf(allocation)).worstLoss;
    expect(worst).toBeLessThanOrEqual(0.0691 + 1e-9);
    expect(allocation.index_equities).toBe(0);
  });
});
