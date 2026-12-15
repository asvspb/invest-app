import { describe, expect, it } from "vitest";
import { ASSET_ORDER, PLAN_CAUTIOUS_SHARES, PLAN_V2_SHARES } from "@shared/advisor-portfolio";
import { runGates, type GatesRunRequest } from "@shared/portfolio-gates-run";
import { buildExpectedReturns, muInputsFor, muNetVector, riskFreeForwardNet } from "@shared/portfolio-mu";
import { maxOverCappedSimplex } from "@shared/portfolio-projection";
import { boundsVectors } from "@shared/portfolio-presets";
import { deriveRiskProfile } from "@shared/portfolio-profile";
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
  }, 15_000);

  it("labels the full run and exposes thresholds", () => {
    const express = runGates(request("express"));
    expect(express.bootstrapLabel).toContain("1 000");
    const full = runGates({
      ...request("full"),
      profile: { ...profile, expectedInflation: 0.044, annualNetWithdrawalRub: 0 },
    });
    expect(full.bootstrapLabel).toContain("10 000");
    expect(full.thresholds.dTolerance).toBeCloseTo(0.125, 10);
    expect(full.thresholds.dTest).toBeGreaterThan(0);
  }, 15_000);

  it("returns structured-cloneable data for postMessage", () => {
    const result = runGates(request("express"));
    expect(() => structuredClone(result)).not.toThrow();
  }, 15_000);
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
  }, 15_000);

  it("falls back to the preset episode when the live window is too short", () => {
    const preset = runGates(requestBase());
    const shortLive = runGates({ ...requestBase(), history: history(10) });
    expect(shortLive.report).toEqual(preset.report);
  }, 15_000);

  it("does not label the snapshot fallback as a live window", () => {
    const preset = runGates(requestBase());
    const snapshot = runGates({ ...requestBase(), history: history(211, "snapshot_fallback") });
    expect(snapshot.report).toEqual(preset.report);
    expect(snapshot.report.gates.find((gate) => gate.id === "G4")?.detailRu).toContain("окно 2022");
  }, 15_000);
});

function requestBase(): GatesRunRequest {
  return { mode: "express", weights, profile, keyRatePercent: 14 };
}

describe("portfolio-gates-run: угловые решения (§7.4)", () => {
  // runGates тяжёлый (как соседние кейсы файла, 8–12 с) — дефолтные 5 с не хватает.
  it("кандидаты сообщают pinnedShare и согласованный флаг cornered", () => {
    const result = runGates(request("express"));
    expect(result.options).toHaveLength(3);
    for (const option of result.options) {
      expect(option.pinnedShare).toBeGreaterThanOrEqual(0);
      expect(option.pinnedShare).toBeLessThanOrEqual(1);
      expect(option.cornered).toBe(option.pinnedShare > 0.5);
    }
  }, 20_000);
});

describe("portfolio-gates-run: форвардная r_f(H-1), box-simplex и живой G7", () => {
  it("считает D_cap по форвардной ставке [1, H] (8.91 % при КС 14 % и 15.29 % при КС 21 %)", () => {
    const r14 = runGates({
      ...request("express"),
      profile: { ...profile, horizonYears: 4, expectedInflation: 0.044, annualNetWithdrawalRub: 0, dTolerance: 0.15, dBuffer: 0.02 },
      keyRatePercent: 14,
    });
    expect(r14.thresholds.dCapacity).toBeCloseTo(0.0891, 3);
    expect(r14.thresholds.dTest).toBeCloseTo(0.0691, 3);

    const r21 = runGates({
      ...request("express"),
      profile: { ...profile, horizonYears: 4, expectedInflation: 0.044, annualNetWithdrawalRub: 0, dTolerance: 0.30, dBuffer: 0.02 },
      keyRatePercent: 21,
    });
    expect(r21.thresholds.dCapacity).toBeCloseTo(0.1529, 3);
  }, 20_000);

  it("G7 perturbedWorstLoss реагирует на живую волатильность context.sigma", () => {
    const makeHistory = (scale: number, asOfDate: string) => {
      const returns = {} as NonNullable<Parameters<typeof runGates>[0]["history"]>["returns"];
      for (const id of ASSET_ORDER) {
        returns[id] = Array.from({ length: 300 }, (_, t) => scale * 0.01 * Math.sin(t + ASSET_ORDER.indexOf(id)));
      }
      return {
        returns,
        dates: Array.from({ length: 300 }, (_, t) => `2026-01-${String((t % 28) + 1).padStart(2, "0")}`),
        asOfDate,
        source: "sqlite" as const,
        stale: false,
      };
    };
    const calm = runGates({ ...request("express"), history: makeHistory(0.2, "2026-12-03") });
    const volatile = runGates({ ...request("express"), history: makeHistory(3.0, "2026-12-04") });
    const g7Calm = calm.report.gates.find((g) => g.id === "G7")?.actualRu ?? "";
    const g7Vol = volatile.report.gates.find((g) => g.id === "G7")?.actualRu ?? "";
    expect(g7Vol).not.toBe(g7Calm);
  }, 15_000);

  it("на пресете v2.3 (6/40/30/15/9/0/0) G7 даёт 10.60 % (calmSigma) и остаётся FAIL", () => {
    const v23: Weights = {
      money_market: 0.06, ofz_pd_ladder: 0.4, corporate_bonds: 0.3,
      replacement_bonds: 0.15, gold: 0.09, index_equities: 0, bank_deposits: 0,
    };
    const res = runGates({
      mode: "express",
      weights: v23,
      profile: { ...profile, horizonYears: 4, expectedInflation: 0.044, annualNetWithdrawalRub: 0, dTolerance: 0.15, dBuffer: 0.02 },
      keyRatePercent: 14,
    });
    const g7 = res.report.gates.find((g) => g.id === "G7");
    expect(g7?.actualRu).toContain("10.60 %");
    expect(g7?.status).toBe("FAIL");
  }, 20_000);

  it("PLAN_V2_SHARES = эталон v2.8 (50/20/20/5/5/0/0), G2-тождество на фикстуре", () => {
    // Инвариант весов (мутационная проверка, п.57). Вердикт гейтов на живой истории —
    // в политике БД id 14 (v2.8, 7/7 PASS); на синтетическом пресете 2022 v2.8 не
    // проходит G1 (фикстурная волатильность ФДМ завышает факторный CVaR).
    expect(PLAN_V2_SHARES.money_market).toBe(50);
    expect(PLAN_V2_SHARES.ofz_pd_ladder).toBe(20);
    expect(PLAN_V2_SHARES.corporate_bonds).toBe(20);
    expect(PLAN_V2_SHARES.replacement_bonds).toBe(5);
    expect(PLAN_V2_SHARES.gold).toBe(5);
    expect(PLAN_V2_SHARES.index_equities).toBe(0);
    expect(PLAN_V2_SHARES.bank_deposits).toBe(0);
    const v28 = Object.fromEntries(ASSET_ORDER.map((id) => [id, (PLAN_V2_SHARES[id] ?? 0) / 100])) as Weights;
    const res = runGates({
      mode: "express",
      weights: v28,
      profile: { ...profile, horizonYears: 4, expectedInflation: 0.044, annualNetWithdrawalRub: 0, dTolerance: 0.15, dBuffer: 0.02 },
      keyRatePercent: 14,
    });
    // TD-41: брутто 2.94 млн > 2.4 млн — 15 % на превышение снижает μ_net с 9.93 до 9.89.
    expect(res.report.gates.find((x) => x.id === "G2")?.actualRu).toContain("9.89 %");
  }, 20_000);

  it("фикстурный sanity конвейера: набор v2.4 (60/10/20/5/5/0/0) проходит G1..G7 = PASS", () => {
    const fixture = { ...Object.fromEntries(ASSET_ORDER.map((id) => [id, (PLAN_V2_SHARES[id] ?? 0) / 100])), money_market: 0.6, ofz_pd_ladder: 0.1 } as Weights;
    const res = runGates({
      mode: "full",
      weights: fixture,
      profile: { ...profile, horizonYears: 4, expectedInflation: 0.044, annualNetWithdrawalRub: 0, dTolerance: 0.15, dBuffer: 0.02 },
      keyRatePercent: 14,
    });
    const g = (id: string) => res.report.gates.find((x) => x.id === id);
    for (const id of ["G1", "G2", "G3", "G4", "G5", "G6", "G7"]) {
      expect(g(id)?.status).toBe("PASS");
    }
    expect(g("G5")?.actualRu).toContain("4.20 %");
    expect(g("G6")?.actualRu).toContain("2.84 σ");
    expect(g("G7")?.actualRu).toContain("4.20 %");
  }, 20_000);

  it("PLAN_CAUTIOUS_SHARES (60/5/10/5/5/0/15) проходит G1..G7 = PASS и монотонен к v2.4", () => {
    const cautious = Object.fromEntries(ASSET_ORDER.map((id) => [id, (PLAN_CAUTIOUS_SHARES[id] ?? 0) / 100])) as Weights;
    const res = runGates({
      mode: "express",
      weights: cautious,
      profile: { ...profile, horizonYears: 4, expectedInflation: 0.044, annualNetWithdrawalRub: 0, dTolerance: 0.15, dBuffer: 0.02 },
      keyRatePercent: 14,
    });
    const g = (id: string) => res.report.gates.find((x) => x.id === id);
    for (const id of ["G1", "G2", "G3", "G4", "G5", "G6", "G7"]) {
      expect(g(id)?.status).toBe("PASS");
    }
    expect(g("G1")?.actualRu).toContain("D = 0.59");
    // TD-41: 15 % вкладов получают льготу 1 млн × maxKeyRate → μ_net выше плоских 13 %.
    expect(g("G2")?.actualRu).toContain("9.47 %");
    expect(g("G3")?.actualRu).toContain("3.71 %");
  }, 20_000);

  it("профильная чувствительность: разные r_req и dCapacity дают разные веса CVAR", () => {
    const base: RiskProfileInput = {
      ...profile, horizonYears: 4, expectedInflation: 0.044,
      annualNetWithdrawalRub: 0, dTolerance: 0.15, dBuffer: 0.02,
    };
    const cvarOf = (p: RiskProfileInput) => {
      const result = runGates({ mode: "express", weights, profile: p, keyRatePercent: 14 });
      const option = result.options.find((item) => item.method === "CVAR");
      if (!option) throw new Error("CVAR missing");
      return option;
    };
    const a = cvarOf(base);
    const b = cvarOf({ ...base, dTolerance: 0.08 });
    const c = cvarOf({ ...base, preserveMode: "nominal" });
    const l1 = (x: Weights, y: Weights): number => ASSET_ORDER.reduce(
      (sum, id) => sum + Math.abs((x[id] ?? 0) - (y[id] ?? 0)), 0,
    );
    expect(a.feasible && b.feasible && c.feasible).toBe(true);
    expect(l1(a.weights, b.weights)).toBeGreaterThan(0.03);
    expect(l1(a.weights, c.weights)).toBeGreaterThan(0.03);
    expect(a.targetReturnUsed).not.toBeCloseTo(b.targetReturnUsed ?? 0, 4);
    expect(a.targetReturnUsed).not.toBeCloseTo(c.targetReturnUsed ?? 0, 4);
  }, 30_000);

  it("INFEASIBLE: при r_req между maxOverCappedSimplex (12.50 %) и max(muNet) (13.26 %) цель недостижима", () => {
    const muInputs = muInputsFor({ horizonYears: 4, piRub: 0.044, keyRatePercent: 14 });
    const muNet = muNetVector(buildExpectedReturns(muInputs));
    const maxCapped = maxOverCappedSimplex(muNet, boundsVectors());
    const maxUnconstrained = Math.max(...muNet);
    expect(maxCapped).toBeCloseTo(0.124972, 4);
    expect(maxUnconstrained).toBeCloseTo(0.132641, 4);

    const infeasibleProfile: RiskProfileInput = {
      ...profile,
      capitalRub: 25_000_000,
      annualNetWithdrawalRub: 2_050_000,
      expectedInflation: 0.044,
      feeDrag: 0,
      preserveMode: "real",
      horizonYears: 4,
    };
    const derived = deriveRiskProfile(infeasibleProfile, riskFreeForwardNet(muInputs), maxCapped);
    expect(derived.rReqNetNom).toBeGreaterThan(maxCapped);
    expect(derived.rReqNetNom).toBeLessThan(maxUnconstrained);
    expect(derived.feasibility).toBe("INFEASIBLE");
  });
});
