import { describe, expect, it } from "vitest";
import { ASSET_ORDER, PLAN_CAUTIOUS_SHARES, PLAN_V2_SHARES, calcPortfolioSummary } from "@shared/advisor-portfolio";
import { simulateAdvisorProjection } from "@shared/advisor-projection";
import { calcAdvisorTax, calcIis3MinYears } from "@shared/advisor-tax";
import { effectiveBondRungMu } from "@shared/portfolio-bond-mu";
import { runGates } from "@shared/portfolio-gates-run";
import { DEFAULT_MU_INPUTS, buildExpectedReturns, muInputsFor } from "@shared/portfolio-mu";
import type { RiskProfileInput, Weights } from "@shared/portfolio-types";

const curve = {
  spot: DEFAULT_MU_INPUTS.spotKeyRate,
  terminal: DEFAULT_MU_INPUTS.terminalKeyRate,
  halfLifeYears: DEFAULT_MU_INPUTS.rateHalfLifeYears,
};

const planWeights = Object.fromEntries(
  ASSET_ORDER.map((id) => [id, (PLAN_V2_SHARES[id] ?? 0) / 100]),
) as Weights;

const td28Profile: RiskProfileInput = {
  capitalRub: 20_000_000, externalCushionRub: 0, horizonYears: 4, annualNetWithdrawalRub: 0,
  preserveMode: "real", expectedInflation: 0.044, effectiveTaxRate: 0.13, feeDrag: 0.003,
  dTolerance: 0.15, dBuffer: 0.02, asOfDate: "2026-12-03", maxDurationYears: 4,
  maxFxShare: 0.3, maxSingleFactorCvarShare: 0.45, maxEquityCvarShare: 0.35,
};

describe("portfolio-reinvest: тождество YTM и классовые доходности", () => {
  it("при константной ставке реинвеста = YTM возвращает YTM с точностью < 1e-12", () => {
    const ytm = 0.15605;
    for (const maturityYears of [2.75, 4.65]) {
      for (const h of [1, 3, 4, 5]) {
        const mu = effectiveBondRungMu(
          { ytm, couponRate: 0.09, maturityYears, targetSpread: 0, creditDrag: 0 },
          h,
          { spot: ytm, terminal: ytm, halfLifeYears: 2 },
          { mode: "fdm_curve", yieldShiftPp: 0 },
        );
        expect(Math.abs(mu - ytm)).toBeLessThan(1e-12);
      }
    }
  });

  it("соблюдает монотонность none < fdm_curve < target_roll и сохраняет ЗО/золото", () => {
    for (const h of [3, 4, 5]) {
      const mNone = buildExpectedReturns(muInputsFor({ horizonYears: h, piRub: 0.044, keyRatePercent: 14, reinvest: { mode: "none", yieldShiftPp: 0 } }));
      const mFdm = buildExpectedReturns(muInputsFor({ horizonYears: h, piRub: 0.044, keyRatePercent: 14, reinvest: { mode: "fdm_curve", yieldShiftPp: 0 } }));
      const mRoll = buildExpectedReturns(muInputsFor({ horizonYears: h, piRub: 0.044, keyRatePercent: 14, reinvest: { mode: "target_roll", yieldShiftPp: 0 } }));

      expect(mNone.ofz_pd_ladder.muGross).toBeLessThan(mFdm.ofz_pd_ladder.muGross);
      expect(mFdm.ofz_pd_ladder.muGross).toBeLessThan(mRoll.ofz_pd_ladder.muGross);
      expect(mNone.corporate_bonds.muGross).toBeLessThan(mFdm.corporate_bonds.muGross);
      expect(mFdm.corporate_bonds.muGross).toBeLessThan(mRoll.corporate_bonds.muGross);
      expect(mNone.replacement_bonds.muGross).toBeCloseTo(mRoll.replacement_bonds.muGross, 12);
      expect(mNone.gold.muGross).toBeCloseTo(mRoll.gold.muGross, 12);
    }
  });

  it("H=4 fdm_curve, target_roll и none дают ожидаемую доходность Плана v2.8", () => {
    const mFdm = buildExpectedReturns(muInputsFor({ horizonYears: 4, piRub: 0.044, keyRatePercent: 14, reinvest: { mode: "fdm_curve", yieldShiftPp: 0 } }));
    const sFdm = calcPortfolioSummary(PLAN_V2_SHARES, 20_000_000, mFdm);
    expect(sFdm.weightedYieldGross).toBeCloseTo(11.76, 1);
    expect(sFdm.weightedYieldNet).toBeCloseTo(10.23, 1);

    const mRoll = buildExpectedReturns(muInputsFor({ horizonYears: 4, piRub: 0.044, keyRatePercent: 14, reinvest: { mode: "target_roll", yieldShiftPp: 0 } }));
    const sRoll = calcPortfolioSummary(PLAN_V2_SHARES, 20_000_000, mRoll);
    expect(sRoll.weightedYieldGross).toBeCloseTo(12.07, 1);
    expect(sRoll.weightedYieldNet).toBeCloseTo(10.50, 1);

    const mNone = buildExpectedReturns(muInputsFor({ horizonYears: 4, piRub: 0.044, keyRatePercent: 14, reinvest: { mode: "none", yieldShiftPp: 0 } }));
    const sNone = calcPortfolioSummary(PLAN_V2_SHARES, 20_000_000, mNone);
    expect(sNone.weightedYieldGross).toBeCloseTo(10.24, 1);
    expect(sNone.weightedYieldNet).toBeCloseTo(8.91, 1);
  });

  it("сдвиг yieldShiftPp строго увеличивает итог target_roll на H=5", () => {
    const baseInput = {
      allocation: PLAN_V2_SHARES,
      capitalRub: 20_000_000,
      horizonYears: 5,
      iisRub: 20_000_000,
      iisOpenYear: 2026,
      maxKeyRateOfYearPercent: 16,
      keyRatePercent: 14,
      piRub: 0.044,
      annualNetWithdrawalRub: 0,
      baseYear: 2026,
    };
    const pNeg = simulateAdvisorProjection({ ...baseInput, reinvest: { mode: "target_roll", yieldShiftPp: -2 } }).point5y;
    const pZero = simulateAdvisorProjection({ ...baseInput, reinvest: { mode: "target_roll", yieldShiftPp: 0 } }).point5y;
    const pPos = simulateAdvisorProjection({ ...baseInput, reinvest: { mode: "target_roll", yieldShiftPp: 2 } }).point5y;
    expect(pNeg.finalCapitalRub).toBeLessThan(pZero.finalCapitalRub);
    expect(pZero.finalCapitalRub).toBeLessThan(pPos.finalCapitalRub);
  });
});

describe("ИИС-3: лестница сроков (5–10 лет) и досрочное закрытие", () => {
  it("calcIis3MinYears: 2024–2026 → 5, 2027 → 6, ..., 2031+ → 10", () => {
    expect(calcIis3MinYears(2024)).toBe(5);
    expect(calcIis3MinYears(2025)).toBe(5);
    expect(calcIis3MinYears(2026)).toBe(5);
    expect(calcIis3MinYears(2027)).toBe(6);
    expect(calcIis3MinYears(2028)).toBe(7);
    expect(calcIis3MinYears(2029)).toBe(8);
    expect(calcIis3MinYears(2030)).toBe(9);
    expect(calcIis3MinYears(2031)).toBe(10);
    expect(calcIis3MinYears(2035)).toBe(10);
  });

  it("проекция 3 / H / 5 лет учитывает досрочное закрытие (openYear=2026 vs 2024 vs 2027)", () => {
    const base = {
      allocation: PLAN_V2_SHARES,
      capitalRub: 20_000_000,
      horizonYears: 4,
      iisRub: 20_000_000,
      maxKeyRateOfYearPercent: 16,
      keyRatePercent: 14,
      piRub: 0.044,
      annualNetWithdrawalRub: 0,
      reinvest: { mode: "fdm_curve" as const, yieldShiftPp: 0 },
      baseYear: 2026,
    };

    const p2026 = simulateAdvisorProjection({ ...base, iisOpenYear: 2026 });
    expect(p2026.point3y.iisExempt).toBe(false);
    expect(p2026.point3y.totalTaxRub).toBeGreaterThan(0);
    expect(p2026.point3y.iisEarlyClosureWarningRu).not.toBeNull();
    expect(p2026.pointHorizon.iisExempt).toBe(false);
    expect(p2026.point5y.iisExempt).toBe(true);
    expect(p2026.point5y.totalTaxRub).toBe(0);
    expect(p2026.point5y.iisEarlyClosureWarningRu).toBeNull();
    expect(p2026.point5y.deltaVsNoReinvestRub).toBeGreaterThan(1_000_000);

    const p2024 = simulateAdvisorProjection({ ...base, iisOpenYear: 2024 });
    expect(p2024.point3y.iisExempt).toBe(true);
    expect(p2024.pointHorizon.iisExempt).toBe(true);
    expect(p2024.point5y.iisExempt).toBe(true);
    expect(p2024.point3y.totalTaxRub).toBe(0);

    const p2027 = simulateAdvisorProjection({ ...base, horizonYears: 7, iisOpenYear: 2027 });
    expect(p2027.point5y.iisExempt).toBe(false);
    expect(p2027.pointHorizon.iisExempt).toBe(true);
    expect(p2027.pointHorizon.totalTaxRub).toBe(0);

    const pBs = simulateAdvisorProjection({ ...base, iisRub: 0, iisOpenYear: 2026 });
    expect(pBs.point3y.iisEarlyClosureWarningRu).toBeNull();
    expect(pBs.point5y.totalTaxRub).toBeGreaterThan(0);
  });

  it("лимит освобождения ИИС-3 30 млн ₽ облагает только превышение", () => {
    const pLarge = simulateAdvisorProjection({
      allocation: PLAN_V2_SHARES,
      capitalRub: 80_000_000,
      horizonYears: 5,
      iisRub: 80_000_000,
      iisOpenYear: 2024,
      maxKeyRateOfYearPercent: 16,
      keyRatePercent: 14,
      piRub: 0.044,
      annualNetWithdrawalRub: 0,
      reinvest: { mode: "fdm_curve", yieldShiftPp: 0 },
      baseYear: 2026,
    });
    expect(pLarge.point5y.iisCapExceeded).toBe(true);
    expect(pLarge.point5y.totalTaxRub).toBeGreaterThan(0);
  });

  it("calcAdvisorTax с iisTerm снимает 0% льготу при досрочном закрытии без задвоения капитала", () => {
    const mu = buildExpectedReturns(muInputsFor({ horizonYears: 4, piRub: 0.044, keyRatePercent: 14 }));
    const early = calcAdvisorTax(PLAN_V2_SHARES, 20_000_000, 16, mu, 20_000_000, 0.044, {
      openYear: 2026, horizonYears: 4, baseYear: 2026,
    });
    expect(early.iisExempt).toBe(false);
    expect(early.iisRub).toBe(20_000_000);
    expect(early.bsRub).toBe(0);
    expect((early.iisRub ?? 0) + (early.bsRub ?? 0)).toBe(20_000_000);
    expect(early.iisGrossIncomeRub).toBeGreaterThan(0);
    expect(early.bsGrossIncomeRub).toBe(0);
    expect(early.taxSavedRub).toBe(0);
    expect(early.taxAmountRub).toBe(early.taxIfAllOnRegularRub);
    expect(early.iisWarningRu).toContain("2031");

    const ok = calcAdvisorTax(PLAN_V2_SHARES, 20_000_000, 16, mu, 20_000_000, 0.044, {
      openYear: 2026, horizonYears: 5, baseYear: 2026,
    });
    expect(ok.iisExempt).toBe(true);
    expect(ok.taxAmountRub).toBe(0);
    expect(ok.taxSavedRub).toBe(ok.taxIfAllOnRegularRub);
    expect(ok.iisWarningRu).toBeNull();
  });

  it("simulateAdvisorProjection: разделение вкладов БС/ИИС-3 и списание изъятий с ИИС-3 при bsStart = 0", () => {
    const cautious = simulateAdvisorProjection({
      allocation: PLAN_CAUTIOUS_SHARES,
      capitalRub: 20_000_000,
      horizonYears: 5,
      iisRub: 17_000_000,
      iisOpenYear: 2026,
      maxKeyRateOfYearPercent: 16,
      keyRatePercent: 14,
      piRub: 0.044,
      annualNetWithdrawalRub: 0,
      reinvest: { mode: "fdm_curve", yieldShiftPp: 0 },
      baseYear: 2026,
    });
    expect(cautious.point5y.totalTaxRub).toBe(156_146);
    const cautiousSmall = simulateAdvisorProjection({
      allocation: PLAN_CAUTIOUS_SHARES,
      capitalRub: 5_000_000,
      horizonYears: 5,
      iisRub: 4_250_000,
      iisOpenYear: 2026,
      maxKeyRateOfYearPercent: 16,
      keyRatePercent: 14,
      piRub: 0.044,
      annualNetWithdrawalRub: 0,
      reinvest: { mode: "fdm_curve", yieldShiftPp: 0 },
      baseYear: 2026,
    });
    expect(cautiousSmall.point5y.totalTaxRub).toBe(0);

    const noWd = simulateAdvisorProjection({
      allocation: PLAN_V2_SHARES,
      capitalRub: 20_000_000,
      horizonYears: 5,
      iisRub: 20_000_000,
      iisOpenYear: 2026,
      maxKeyRateOfYearPercent: 16,
      keyRatePercent: 14,
      piRub: 0.044,
      annualNetWithdrawalRub: 0,
      reinvest: { mode: "fdm_curve", yieldShiftPp: 0 },
      baseYear: 2026,
    });
    const withWd = simulateAdvisorProjection({
      allocation: PLAN_V2_SHARES,
      capitalRub: 20_000_000,
      horizonYears: 5,
      iisRub: 20_000_000,
      iisOpenYear: 2026,
      maxKeyRateOfYearPercent: 16,
      keyRatePercent: 14,
      piRub: 0.044,
      annualNetWithdrawalRub: 1_500_000,
      reinvest: { mode: "fdm_curve", yieldShiftPp: 0 },
      baseYear: 2026,
    });
    expect(withWd.point5y.finalCapitalRub).toBeLessThan(noWd.point5y.finalCapitalRub);
    expect(withWd.point5y.iisExempt).toBe(false);
  });

  it("инвариант TD-28 при fdm_curve: G2-тождество по трём режимам реинвеста", () => {
    for (const mode of ["fdm_curve", "target_roll", "none"] as const) {
      const reinvest = { mode, yieldShiftPp: 2 };
      const mu = buildExpectedReturns(muInputsFor({ horizonYears: 4, piRub: 0.044, keyRatePercent: 14, reinvest }));
      const summary = calcPortfolioSummary(PLAN_V2_SHARES, 20_000_000, mu);
      const gates = runGates({ mode: "express", weights: planWeights, profile: td28Profile, keyRatePercent: 14, reinvest });
      const g2 = gates.report.gates.find((g) => g.id === "G2");
      expect(g2?.actualRu).toBe(`μ_net = ${(summary.weightedYieldNet - td28Profile.feeDrag * 100).toFixed(2)} %`);
    }
  }, 20_000);

  it("веса PLAN_V2_SHARES = v2.8; sanity G1..G7 на наборе v2.4", () => {
    // Инвариант весов: PLAN_V2_SHARES = v2.8 (мутационная проверка, п.57)
    expect(PLAN_V2_SHARES.money_market).toBe(50);
    expect(PLAN_V2_SHARES.ofz_pd_ladder).toBe(20);
    expect(PLAN_V2_SHARES.corporate_bonds).toBe(20);
    expect(PLAN_V2_SHARES.replacement_bonds).toBe(5);
    expect(PLAN_V2_SHARES.gold).toBe(5);
    expect(PLAN_V2_SHARES.index_equities).toBe(0);
    expect(PLAN_V2_SHARES.bank_deposits).toBe(0);
    // Вердикт гейтов на живой истории — в политике БД id 14 (v2.8, 7/7 PASS).
    // На синтетическом пресете 2022 v2.8 не проходит G1 (факторная концентрация ФДМ
    // при фикстурной волатильности) — sanity конвейера держим на наборе v2.4:
    const fixtureV24 = { ...planWeights, money_market: 0.6, ofz_pd_ladder: 0.1 };
    const full = runGates({ mode: "full", weights: fixtureV24, profile: td28Profile, keyRatePercent: 14 });
    for (const id of ["G1", "G2", "G3", "G4", "G5", "G6", "G7"]) {
      expect(full.report.gates.find((g) => g.id === id)?.status).toBe("PASS");
    }
    expect(curve.spot).toBe(0.14);
  }, 30_000);
});
