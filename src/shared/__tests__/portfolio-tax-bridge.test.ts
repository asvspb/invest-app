import { describe, expect, it } from "vitest";
import { ASSET_ORDER, PLAN_V2_SHARES } from "@shared/advisor-portfolio";
import { buildExpectedReturns, muInputsFor, type MuByClass } from "@shared/portfolio-mu";
import {
  effectiveMuVectorForProfile,
  portfolioNetReturnAfterTaxAndFees,
  profileTaxOptions,
  taxOptionsFromInputs,
} from "@shared/portfolio-tax-bridge";
import { runGates } from "@shared/portfolio-gates-run";
import type { AdvisorInputs } from "@shared/advisor-types";
import type { RiskProfileInput, Weights } from "@shared/portfolio-types";

const mu: MuByClass = buildExpectedReturns(
  muInputsFor({ horizonYears: 4, piRub: 0.044, keyRatePercent: 14 }),
);

const weightsOf = (shares: Partial<Record<string, number>>): Weights => {
  const weights = {} as Weights;
  for (const id of ASSET_ORDER) weights[id] = (shares[id] ?? 0) / 100;
  return weights;
};

const baseProfile = (capitalRub: number): RiskProfileInput => ({
  capitalRub,
  externalCushionRub: 0,
  horizonYears: 4,
  annualNetWithdrawalRub: 0,
  preserveMode: "real",
  expectedInflation: 0.044,
  effectiveTaxRate: 0.13,
  feeDrag: 0.003,
  dTolerance: 0.15,
  dBuffer: 0.02,
  asOfDate: "2026-12-03",
  maxDurationYears: 4,
  maxFxShare: 0.3,
  maxSingleFactorCvarShare: 0.45,
  maxEquityCvarShare: 0.35,
});

/** Брутто-доход портфеля, ₽/год — для оценки порога 2.4 млн. */
const grossRubOf = (weights: Weights, capitalRub: number): number =>
  capitalRub * ASSET_ORDER.reduce((sum, id) => sum + (weights[id] ?? 0) * mu[id].muGross, 0);

describe("TD-41 §3.3: portfolio-tax-bridge", () => {
  it("малый портфель (5 млн, без ИИС/вкладов): accurate ≈ плоские 13 % − feeDrag (± 1 б.п.)", () => {
    const profile = baseProfile(5_000_000);
    const weights = weightsOf(PLAN_V2_SHARES as Record<string, number>);
    // Брутто ~588 тыс. ₽ < 2.4 млн → прогрессия не работает, 13 % плоско.
    expect(grossRubOf(weights, 5_000_000)).toBeLessThan(2_400_000);
    const accurate = portfolioNetReturnAfterTaxAndFees(weights, profile, mu, 14);
    const linear = ASSET_ORDER.reduce(
      (sum, id) => sum + (weights[id] ?? 0) * (mu[id].muNet - profile.feeDrag),
      0,
    );
    expect(Math.abs(accurate - linear)).toBeLessThan(0.0001);
  });

  it("крупный портфель (40 млн, БС): прогрессия 15 % снижает accurate ниже линейных 13 %", () => {
    const profile = baseProfile(40_000_000);
    const weights = weightsOf(PLAN_V2_SHARES as Record<string, number>);
    expect(grossRubOf(weights, 40_000_000)).toBeGreaterThan(2_400_000);
    const accurate = portfolioNetReturnAfterTaxAndFees(weights, profile, mu, 14);
    const linear = ASSET_ORDER.reduce(
      (sum, id) => sum + (weights[id] ?? 0) * (mu[id].muNet - profile.feeDrag),
      0,
    );
    expect(accurate).toBeLessThan(linear);
    expect(linear - accurate).toBeGreaterThan(0.0005);
  });

  it("ИИС-3 10 млн (срок соблюдён): G2 выше БС; досрочное закрытие роняет до уровня БС", () => {
    const weights = weightsOf(PLAN_V2_SHARES as Record<string, number>);
    const bsOnly = { ...baseProfile(40_000_000) };
    // openYear 2024: unlock 2029, план до 2030 → льгота действует.
    const iisGood = { ...baseProfile(40_000_000), iisRub: 10_000_000, iisOpenYear: 2024 };
    // openYear 2026: minYears 5 → unlock 2031 > 2030 — досрочное закрытие в горизонте плана.
    const iisEarly = { ...baseProfile(40_000_000), iisRub: 10_000_000, iisOpenYear: 2026 };
    const netBs = portfolioNetReturnAfterTaxAndFees(weights, bsOnly, mu, 14);
    const netIis = portfolioNetReturnAfterTaxAndFees(weights, iisGood, mu, 14);
    const netEarly = portfolioNetReturnAfterTaxAndFees(weights, iisEarly, mu, 14);
    expect(netIis).toBeGreaterThan(netBs);
    expect(netEarly).toBeCloseTo(netBs, 6);
  });

  it("effectiveMuVectorForProfile: без вкладов/ИИС и < 2.4 млн — тождество μ_net − feeDrag", () => {
    const small = baseProfile(5_000_000);
    const plan = weightsOf(PLAN_V2_SHARES as Record<string, number>);
    const vector = effectiveMuVectorForProfile(small, mu, 14, plan);
    for (let i = 0; i < ASSET_ORDER.length; i += 1) {
      // netIncomeRub округляется до целого ₽ — допуск 1e-6, не машинная точность.
      expect(vector[i]).toBeCloseTo(mu[ASSET_ORDER[i]!].muNet - small.feeDrag, 6);
    }
    const large = baseProfile(40_000_000);
    const vectorLarge = effectiveMuVectorForProfile(large, mu, 14);
    const sumLarge = ASSET_ORDER.reduce(
      (sum, id, i) => sum + ((PLAN_V2_SHARES[id] ?? 0) / 100) * (vectorLarge[i] ?? 0),
      0,
    );
    const accurate = portfolioNetReturnAfterTaxAndFees(
      weightsOf(PLAN_V2_SHARES as Record<string, number>), large, mu, 14,
    );
    // Линейная аппроксимация: расхождение с точным G2 в пределах ~0.1 п.п.
    expect(sumLarge).toBeCloseTo(accurate, 2);
  });

  it("P1-регрессия: keepFactor без двойного feeDrag — точное тождество на referenceWeights", () => {
    const large = { ...baseProfile(40_000_000) };  // feeDrag = 0.003 > 0
    const plan = weightsOf(PLAN_V2_SHARES as Record<string, number>);
    const vector = effectiveMuVectorForProfile(large, mu, 14, plan);
    const accurate = portfolioNetReturnAfterTaxAndFees(plan, large, mu, 14);
    const sum = ASSET_ORDER.reduce(
      (acc, id) => acc + (plan[id] ?? 0) * (vector[ASSET_ORDER.indexOf(id)] ?? 0),
      0,
    );
    // До фикса: Σ w·μ_eff = M·(A−f)/(M−f) − f ≠ A (смещение f·(A−M)/(M−f)).
    expect(sum).toBeCloseTo(accurate, 9);
  });

  it("runGates (клиент) и точный G2 согласованы: G2 на 40 млн ниже, чем на 5 млн", () => {
    const g2Of = (capitalRub: number, iisRub?: number, iisOpenYear?: number): number => {
      const result = runGates({
        mode: "express",
        weights: weightsOf(PLAN_V2_SHARES as Record<string, number>),
        profile: { ...baseProfile(capitalRub), iisRub, iisOpenYear },
        keyRatePercent: 14,
      });
      const g2 = result.report.gates.find((gate) => gate.id === "G2");
      const match = /μ_net = ([\d.]+) %/.exec(g2?.actualRu ?? "");
      return match ? Number(match[1]) : Number.NaN;
    };
    const small = g2Of(5_000_000);
    const large = g2Of(40_000_000);
    expect(small).toBeGreaterThan(large);
    const iis = g2Of(40_000_000, 10_000_000, 2024);
    expect(iis).toBeGreaterThan(large);
  });

  it("taxOptionsFromInputs / profileTaxOptions нормализуют входы", () => {
    const inputs: AdvisorInputs = {
      capitalRub: 25_000_000, horizonYears: 4, annualNetWithdrawalRub: 0,
      preserveMode: "real", externalCushionRub: 0, stopPercent: -15,
      keyRatePercent: 14, maxKeyRateOfYearPercent: 16, requestedYieldPercent: 0,
      targetCapitalRub: 0, iisRub: 10_000_000, iisOpenYear: 2026,
    };
    expect(taxOptionsFromInputs(inputs)).toEqual({
      iisRub: 10_000_000, iisOpenYear: 2026, maxKeyRatePercent: 16,
    });
    expect(profileTaxOptions(baseProfile(5_000_000))).toEqual({
      iisRub: 0, maxKeyRatePercent: 0,
    });
  });
});
