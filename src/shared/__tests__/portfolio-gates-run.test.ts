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

describe("portfolio-gates-run: live history", () => {
  const history = (
    observations: number,
    source: "sqlite" | "snapshot_fallback" = "sqlite",
  ): Parameters<typeof runGates>[0]["history"] => {
    const returns = {} as Record<string, number[]>;
    for (const id of ASSET_ORDER) {
      returns[id] = Array.from({ length: observations }, (_, t) => (
        0.0004 + 0.001 * Math.sin((t + 1) * (ASSET_ORDER.indexOf(id) + 1) * 0.13)
      ));
    }
    return {
      returns: returns as NonNullable<Parameters<typeof runGates>[0]["history"]>["returns"],
      dates: Array.from({ length: observations }, (_, t) => `2026-${String(1 + (t % 9)).padStart(2, "0")}`),
      asOfDate: "2026-12-02",
      source,
      stale: false,
    };
  };

  it("uses a live window of 60+ observations deterministically", () => {
    const request = { ...requestBase(), history: history(120) };
    const first = runGates(request);
    const second = runGates(request);
    expect(second.report).toEqual(first.report);
    expect(() => structuredClone(first)).not.toThrow();
  });

  it("falls back to the preset episode when the live window is too short", () => {
    const preset = runGates(requestBase());
    const shortLive = runGates({ ...requestBase(), history: history(10) });
    expect(shortLive.report).toEqual(preset.report);
  });

  it("does not label the snapshot fallback as a live window", () => {
    const preset = runGates(requestBase());
    const snapshot = runGates({ ...requestBase(), history: history(211, "snapshot_fallback") });
    expect(snapshot.report).toEqual(preset.report);
    expect(snapshot.report.gates.find((gate) => gate.id === "G4")?.detailRu).toContain("окно 2022");
  });
});

function requestBase(): GatesRunRequest {
  return { mode: "express", weights, profile, keyRatePercent: 14 };
}

describe("portfolio-gates-run: угловые решения (§7.4)", () => {
  it("кандидаты сообщают pinnedShare и согласованный флаг cornered", () => {
    const result = runGates(request("express"));
    expect(result.options).toHaveLength(3);
    for (const option of result.options) {
      expect(option.pinnedShare).toBeGreaterThanOrEqual(0);
      expect(option.pinnedShare).toBeLessThanOrEqual(1);
      expect(option.cornered).toBe(option.pinnedShare > 0.5);
    }
  });
});
