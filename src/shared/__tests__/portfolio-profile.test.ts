import { describe, expect, it } from "vitest";
import {
  calcRequiredReturn,
  calcRiskCapacity,
  deriveRiskProfile,
  evaluateFeasibility,
  splitAlmContours,
} from "@shared/portfolio-profile";
import type { RiskProfileInput } from "@shared/portfolio-types";

const baseProfile: RiskProfileInput = {
  capitalRub: 25_000_000,
  externalCushionRub: 0,
  horizonYears: 5,
  annualNetWithdrawalRub: 600_000,
  preserveMode: "real",
  expectedInflation: 0.06,
  effectiveTaxRate: 0.1,
  feeDrag: 0.003,
  dTolerance: 0.125,
  dBuffer: 0.02,
  asOfDate: "2026-12-03",
  maxDurationYears: 4,
  maxFxShare: 0.3,
  maxSingleFactorCvarShare: 0.45,
  maxEquityCvarShare: 0.35,
};

describe("portfolio-profile: required return", () => {
  it("computes real required return with tax and fee drag", () => {
    const result = calcRequiredReturn(baseProfile);
    expect(result.withdrawalRate).toBeCloseTo(0.024, 10);
    expect(result.rReqNetNom).toBeCloseTo(0.08544, 5);
    expect(result.rReqGross).toBeCloseTo(0.097933, 5);
  });

  it("uses the withdrawal rate for nominal preservation", () => {
    const result = calcRequiredReturn({ ...baseProfile, preserveMode: "nominal" });
    expect(result.rReqNetNom).toBeCloseTo(0.024, 10);
  });

  it("solves target-mode IRR", () => {
    const result = calcRequiredReturn({
      ...baseProfile,
      capitalRub: 1_000_000,
      annualNetWithdrawalRub: 0,
      preserveMode: "target",
      targetTerminalCapitalRub: 1_210_000,
      horizonYears: 2,
      effectiveTaxRate: 0,
      feeDrag: 0,
    });
    expect(result.rReqNetNom).toBeCloseTo(0.1, 8);
  });

  it("returns zeros without NaN for invalid capital", () => {
    const result = calcRequiredReturn({ ...baseProfile, capitalRub: 0 });
    expect(result).toEqual({ withdrawalRate: 0, rReqNetNom: 0, rReqGross: 0 });
  });

  it("marks an unreachable target as infeasible instead of zero", () => {
    const result = calcRequiredReturn({
      ...baseProfile,
      capitalRub: 1_000_000,
      annualNetWithdrawalRub: 0,
      preserveMode: "target",
      targetTerminalCapitalRub: 100_000_000,
      horizonYears: 2,
    });
    expect(result.rReqNetNom).toBe(Number.POSITIVE_INFINITY);
    expect(evaluateFeasibility(result.rReqNetNom, 0.07, 0.12)).toBe("INFEASIBLE");
  });
});

describe("portfolio-profile: risk capacity", () => {
  it("caps capacity by tolerance and subtracts the buffer", () => {
    const capacity = calcRiskCapacity(baseProfile, 0.15);
    expect(capacity).toBeGreaterThanOrEqual(0.125);
    const derived = deriveRiskProfile(baseProfile, 0.15, 0.2);
    expect(derived.dCapacity).toBeGreaterThanOrEqual(0.125);
    expect(derived.dStop).toBeCloseTo(0.125, 10);
    expect(derived.dTest).toBeCloseTo(0.105, 10);
  });

  it("returns zero for invalid capital", () => {
    const capacity = calcRiskCapacity({ ...baseProfile, capitalRub: -1 }, 0.15);
    expect(capacity).toBe(0);
  });

  it("matches the analytical capacity without withdrawals", () => {
    const capacity = calcRiskCapacity({
      ...baseProfile,
      capitalRub: 1_000_000,
      annualNetWithdrawalRub: 0,
      preserveMode: "nominal",
      horizonYears: 2,
    }, 0.25);
    expect(capacity).toBeCloseTo(0.2, 6);
  });
});

describe("portfolio-profile: feasibility and ALM", () => {
  it("classifies feasibility against risk-free and maximum returns", () => {
    expect(evaluateFeasibility(0.08544, 0.09, 0.12)).toBe("ACHIEVABLE_RISK_FREE");
    expect(evaluateFeasibility(0.08544, 0.07, 0.12)).toBe("REQUIRES_RISK_BUDGET");
    expect(evaluateFeasibility(0.08544, 0.07, 0.08)).toBe("INFEASIBLE");
  });

  it("splits two ALM contours by near-term withdrawals", () => {
    const alm = splitAlmContours(baseProfile, 2);
    expect(alm.contourARub).toBeCloseTo(1_200_000, 6);
    expect(alm.contourBRub).toBeCloseTo(23_800_000, 6);
    expect(alm.contourAShare).toBeCloseTo(0.048, 10);
    expect(alm.monthsCovered).toBeCloseTo(24, 10);
  });

  it("lets the external cushion shrink Contour A without touching capital", () => {
    const covered = splitAlmContours({ ...baseProfile, externalCushionRub: 1_200_000 }, 2);
    expect(covered.contourARub).toBe(0);
    expect(covered.contourBRub).toBe(25_000_000);
    expect(covered.monthsCovered).toBe(0);

    const partial = splitAlmContours({ ...baseProfile, externalCushionRub: 300_000 }, 2);
    expect(partial.contourARub).toBeCloseTo(900_000, 6);
    expect(partial.contourBRub).toBeCloseTo(24_100_000, 6);
  });

  it("caps Contour A at capital and ignores a negative cushion", () => {
    const huge = splitAlmContours({
      ...baseProfile,
      externalCushionRub: -500_000,
      annualNetWithdrawalRub: 20_000_000,
    }, 3);
    expect(huge.contourARub).toBe(25_000_000);
    expect(huge.contourBRub).toBe(0);
  });
});

describe("TD-36: индексация изъятий в preserveMode === real", () => {
  const analytic = {
    ...baseProfile,
    capitalRub: 1_000_000,
    annualNetWithdrawalRub: 100_000,
    preserveMode: "real" as const,
    expectedInflation: 0.10,
    horizonYears: 2,
  };
  it("real: D_cap = 0.002667 (изъятия W·(1+π)^year)", () => {
    expect(calcRiskCapacity(analytic, 0.50)).toBeCloseTo(0.002667, 5);
  });
  it("nominal: индексация не применяется, D_cap = 1/6", () => {
    expect(calcRiskCapacity({ ...analytic, preserveMode: "nominal" }, 0.50)).toBeCloseTo(1 / 6, 5);
  });
  it("W = 0: индексация изъятий не влияет на D_cap", () => {
    const cap = calcRiskCapacity({ ...analytic, annualNetWithdrawalRub: 0 }, 0.50);
    expect(cap).toBeCloseTo(1 - 1_210_000 / (1_000_000 * 1.5), 6);
  });
});
