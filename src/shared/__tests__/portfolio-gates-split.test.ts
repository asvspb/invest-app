import { describe, expect, it } from "vitest";
import { ASSET_ORDER, PLAN_V2_SHARES } from "@shared/advisor-portfolio";
import { runGates, type GatesHistory } from "@shared/portfolio-gates-run";
import type { RiskProfileInput, Weights } from "@shared/portfolio-types";

const profile: RiskProfileInput = {
  capitalRub: 25_000_000, externalCushionRub: 0, horizonYears: 4,
  annualNetWithdrawalRub: 0, preserveMode: "real", expectedInflation: 0.044,
  effectiveTaxRate: 0.13, feeDrag: 0.003, dTolerance: 0.15, dBuffer: 0.02,
  asOfDate: "2026-12-03", maxDurationYears: 4, maxFxShare: 0.3,
  maxSingleFactorCvarShare: 0.45, maxEquityCvarShare: 0.35,
};

const weights = Object.fromEntries(
  ASSET_ORDER.map((id) => [id, (PLAN_V2_SHARES[id] ?? 0) / 100]),
) as Weights;

const makeHistory = (tailShock: boolean, observations = 600): GatesHistory => {
  const returns = {} as GatesHistory["returns"];
  for (const id of ASSET_ORDER) {
    const j = ASSET_ORDER.indexOf(id);
    returns[id] = Array.from({ length: observations }, (_, t) => {
      const base = 0.0004 + 0.001 * Math.sin((t + 1) * (j + 1) * 0.13);
      if (tailShock && t >= Math.floor(observations * 0.6)) {
        return base + (j % 2 === 0 ? -0.004 : 0.002);
      }
      return base;
    });
  }
  const dates = Array.from({ length: observations }, (_, t) => {
    const day = new Date(Date.UTC(2024, 0, 1 + t)).toISOString().slice(0, 10);
    return day;
  });
  return { returns, dates, asOfDate: "2026-12-03", source: "sqlite", stale: false };
};

describe("Батч 2 §2B.1: разделение окон оптимизации и валидации", () => {
  it("600 дней → split_holdout, хвост 40 % меняет G1/G4, но не веса оптимизаторов", () => {
    const first = runGates({
      mode: "express", weights, profile, keyRatePercent: 14, history: makeHistory(false),
    });
    const second = runGates({
      mode: "express", weights, profile, keyRatePercent: 14, history: makeHistory(true),
    });
    expect(first.report.validationWindowMode).toBe("split_holdout");
    expect(first.report.optimizationWindowLabelRu).toContain("348");
    expect(first.report.validationWindowLabelRu).toContain("252");
    const optWeights = (r: typeof first) => r.options.map((option) => option.weights);
    expect(optWeights(second)).toEqual(optWeights(first));
    const g4 = (r: typeof first) => r.report.gates.find((g) => g.id === "G4")?.actualRu;
    expect(g4(second)).not.toBe(g4(first));
    expect(second.report.riskBudget.cvar95).not.toBeCloseTo(first.report.riskBudget.cvar95, 10);
  }, 30_000);

  it("короткая история/2022 — in_sample; <250 дней — UNVERIFIED по данным", () => {
    const short = runGates({
      mode: "express", weights, profile, keyRatePercent: 14,
      history: makeHistory(false, 200),
    });
    expect(short.report.validationWindowMode).toBe("in_sample");
    expect(short.report.statusAxes.data).toBe("UNVERIFIED");
    const noSplit = runGates({
      mode: "express", weights, profile, keyRatePercent: 14,
      history: makeHistory(false), splitValidationWindow: false,
    });
    expect(noSplit.report.validationWindowMode).toBe("in_sample");
    expect(noSplit.report.statusAxes.model).toBe("PASS");
    expect(noSplit.report.statusAxes.execution).toBe("UNVERIFIED");
  }, 30_000);
});
