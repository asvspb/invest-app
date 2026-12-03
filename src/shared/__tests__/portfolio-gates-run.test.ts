import { describe, expect, it } from "vitest";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import { runGates, type GatesRunRequest } from "@shared/portfolio-gates-run";
import type { RiskProfileInput, Weights } from "@shared/portfolio-types";

const weights = (() => {
  const shares: Record<string, number> = {
    money_market: 6, ofz_pd_ladder: 40, corporate_bonds: 15,
    replacement_bonds: 15, gold: 9, index_equities: 15, bank_deposits: 0,
  };
  const result = {} as Weights;
  for (const id of ASSET_ORDER) result[id] = (shares[id] ?? 0) / 100;
  return result;
})();

const profile: RiskProfileInput = {
  capitalRub: 25_000_000,
  externalCushionRub: 0,
  horizonYears: 5,
  annualNetWithdrawalRub: 600_000,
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

const request = (mode: "express" | "full"): GatesRunRequest => ({
  mode, weights, profile, keyRatePercent: 14,
});

describe("portfolio-gates-run: worker payload", () => {
  it("is deterministic for the express mode", () => {
    const first = runGates(request("express"));
    const second = runGates(request("express"));
    expect(second.report).toEqual(first.report);
    expect(second.options.map((option) => option.weights)).toEqual(
      first.options.map((option) => option.weights),
    );
  });

  it("labels the full run and exposes thresholds", () => {
    const express = runGates(request("express"));
    expect(express.bootstrapLabel).toContain("1 000");
    const full = runGates(request("full"));
    expect(full.bootstrapLabel).toContain("10 000");
    expect(full.thresholds.dTolerance).toBeCloseTo(0.125, 10);
    expect(full.thresholds.dTest).toBeGreaterThan(0);
  });

  it("returns structured-cloneable data for postMessage", () => {
    const result = runGates(request("express"));
    expect(() => structuredClone(result)).not.toThrow();
  });
});
