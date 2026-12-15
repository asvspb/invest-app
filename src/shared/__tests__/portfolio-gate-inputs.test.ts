import { describe, expect, it } from "vitest";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import { ASSET_PARAMS, WEIGHT_BOUNDS } from "@shared/portfolio-presets";
import {
  CALIBRATION_YEARS,
  buildGateInputs,
  perturbedWorstLoss,
  standardErrors,
} from "@shared/portfolio-gate-inputs";
import { evaluateGates } from "@shared/portfolio-gates";
import type {
  RiskContributionReport,
  RiskProfileDerived,
  RiskProfileInput,
  Weights,
} from "@shared/portfolio-types";

const weightsOf = (fractions: Partial<Record<string, number>>): Weights => {
  const weights = {} as Weights;
  for (const id of ASSET_ORDER) weights[id] = fractions[id] ?? 0;
  return weights;
};

describe("portfolio-gate-inputs: SE(μ̂)", () => {
  it("uses the annual standard error σ/√T with T = 20 years, not the daily σ/√252", () => {
    const vol = 0.244;
    const [annualSe] = standardErrors([vol]);
    expect(annualSe).toBeCloseTo(vol / Math.sqrt(CALIBRATION_YEARS), 10);
    expect(annualSe).toBeCloseTo(0.05456, 4);
    const dailySe = vol / Math.sqrt(252);
    expect((annualSe ?? 0) / dailySe).toBeCloseTo(Math.sqrt(252 / CALIBRATION_YEARS), 6);
  });
});

describe("portfolio-gate-inputs: G7 perturbation", () => {
  it("lowers the mean by one annual SE and floors the loss at zero", () => {
    const weights = weightsOf({ money_market: 1 });
    const loss = perturbedWorstLoss(weights, [0.05], [0.5], [[0]], 0);
    expect(loss).toBeCloseTo(0.5 / Math.sqrt(CALIBRATION_YEARS) - 0.05, 6);
  });

  it("never returns less than the calibrated synthetic stress", () => {
    const weights = weightsOf({ money_market: 1 });
    expect(perturbedWorstLoss(weights, [0.2], [0.5], [[0]], 0.31)).toBeCloseTo(0.31, 12);
  });
});

describe("portfolio-gate-inputs: assembly", () => {
  const profile: RiskProfileInput = {
    capitalRub: 25_000_000,
    externalCushionRub: 0,
    horizonYears: 5,
    annualNetWithdrawalRub: 0,
    preserveMode: "real",
    expectedInflation: 0.06,
    effectiveTaxRate: 0.13,
    feeDrag: 0.003,
    dTolerance: 0.125,
    dBuffer: 0.02,
    asOfDate: "2026-12-03",
    maxDurationYears: 4,
    maxFxShare: 0.3,
    maxSingleFactorCvarShare: 0.45,
    maxEquityCvarShare: 0.35,
  };
  const derivedRisk: RiskProfileDerived = {
    withdrawalRate: 0,
    rReqNetNom: 0.0636,
    rReqGross: 0.0761,
    dCapacity: 0.1057,
    dStop: 0.1057,
    dTest: 0.0857,
    feasibility: "REQUIRES_RISK_BUDGET",
    alm: {
      contourARub: 0, contourBRub: 25_000_000, contourAShare: 0, monthsCovered: 0,
      horizon12mRub: 0,
    },
    almLiquidityFloor: 0,
  };
  const riskBudget: RiskContributionReport = {
    volAnnual: 0.1,
    cvar95: 0.12,
    rcVol: weightsOf({}),
    rcCvar: weightsOf({}),
    portfolioDuration: 2.1,
    maxFactorCvarShare: 0.2,
    equityCvarShare: 0.15,
  };
  const weights = weightsOf({
    money_market: 0.06,
    ofz_pd_ladder: 0.4,
    corporate_bonds: 0.15,
    replacement_bonds: 0.15,
    gold: 0.09,
    index_equities: 0.15,
  });

  it("wires the canonical bounds, expected net return and derived thresholds", () => {
    const muNet = ASSET_ORDER.map(() => 0.1);
    const inputs = buildGateInputs({
      weights,
      profile,
      derivedRisk,
      maxDurationYears: 1.71,
      historicalWorstMdd: 0.218,
      bootstrapProbExceedStop: 0.03,
      bootstrapCvar95Mdd: 0.19,
      syntheticWorstLoss: 0.1465,
      reverseStress: { shockVector: weightsOf({}), mahalanobisDistance: 3, passesDistanceGate: true },
      perturbedSigma: [[0]],
      annualVols: ASSET_ORDER.map(() => 0.1),
      muNet,
      riskBudget,
    });
    expect(inputs.bounds).toBe(WEIGHT_BOUNDS);
    // G2 uses μ_eff = μ_net − feeDrag (same scale as the CVaR solver).
    const expected = ASSET_ORDER.reduce(
      (sum, id, i) => sum + (weights[id] ?? 0) * ((muNet[i] ?? 0) - profile.feeDrag),
      0,
    );
    expect(inputs.expectedNetReturn).toBeCloseTo(expected, 12);
    expect(inputs.dStop).toBe(0.1057);
    expect(inputs.dTest).toBe(0.0857);
    expect(inputs.maxDurationYears).toBe(1.71);
    expect(inputs.fxShare).toBeCloseTo(0.15, 12);
    expect(inputs.perturbedWorstLoss).toBeGreaterThanOrEqual(0.1465);
  });

  it("falls back to the preset μ vector when the assembly omits it", () => {
    const inputs = buildGateInputs({
      weights,
      profile,
      derivedRisk,
      maxDurationYears: 1.71,
      historicalWorstMdd: 0.218,
      bootstrapProbExceedStop: 0.03,
      bootstrapCvar95Mdd: 0.19,
      syntheticWorstLoss: 0.1465,
      reverseStress: { shockVector: weightsOf({}), mahalanobisDistance: 3, passesDistanceGate: true },
      perturbedSigma: [[0]],
      annualVols: ASSET_ORDER.map(() => 0.1),
      riskBudget,
    });
    const expected = ASSET_ORDER.reduce(
      (sum, id) => sum + (weights[id] ?? 0) * (ASSET_PARAMS[id].muNet - profile.feeDrag),
      0,
    );
    expect(inputs.expectedNetReturn).toBeCloseTo(expected, 12);
  });

  it("G2 падает при μ_net = r_req + 0.001 и feeDrag = 0.003", () => {
    const moneyOnly = weightsOf({ money_market: 1 });
    const assembly = (feeDrag: number) => buildGateInputs({
      weights: moneyOnly,
      profile: { ...profile, feeDrag },
      derivedRisk: { ...derivedRisk, rReqNetNom: 0.0636 },
      maxDurationYears: 1.71,
      historicalWorstMdd: 0,
      bootstrapProbExceedStop: 0,
      bootstrapCvar95Mdd: 0,
      syntheticWorstLoss: 0,
      reverseStress: { shockVector: weightsOf({}), mahalanobisDistance: 3, passesDistanceGate: true },
      perturbedSigma: [[0]],
      annualVols: ASSET_ORDER.map(() => 0.1),
      muNet: ASSET_ORDER.map(() => 0.0646),
      riskBudget,
    });
    const g2 = (feeDrag: number) => evaluateGates(assembly(feeDrag))
      .gates.find((gate) => gate.id === "G2")?.status;
    expect(g2(0.003)).toBe("FAIL");
    expect(g2(0)).toBe("PASS");
  });
});
