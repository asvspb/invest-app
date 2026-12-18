import { describe, expect, it } from "vitest";
import {
  BOND_FX_UI_TEXT,
  buildFxScenarios,
  calculateFxBond,
  fullHoldingYears,
  interpolateFxRate,
  isFxBond,
  isRubSettlementCurrency,
  type FxBondParams,
  type FxBondTaxMode,
} from "@shared/bond-fx";

const COUPON_DATES = [
  "2027-01-14", "2027-07-14", "2028-01-14", "2028-07-14", "2029-01-14",
  "2029-07-14", "2030-01-14", "2030-07-14", "2031-01-14", "2031-07-14",
];

function params(sellFxRate: number, taxMode: FxBondTaxMode = "regular"): FxBondParams {
  return {
    quantity: 10,
    faceValueFx: 1000,
    faceUnit: "USD",
    buyPricePercent: 77.5,
    sellPricePercent: 100,
    buyDate: "2026-12-18",
    sellDate: "2031-07-14",
    buyFxRate: 83.29,
    sellFxRate,
    coupons: COUPON_DATES.map((date) => ({ date, valueFx: 17.5 })),
    buyNkdFx: 15.26,
    sellNkdFx: 0,
    brokerCommissionPercent: 0.3,
    taxMode,
    showDetails: true,
  };
}


describe("bond-fx: Golden-кейсы RU000A105JT4", () => {
  it("G1 83.29 → 83.29 regular: прибыль 315 976.62, НДФЛ 41 076.96, 9.11 %", () => {
    const r = calculateFxBond(params(83.29));
    expect(r.totalInvestedFx).toBeCloseTo(7926.31, 2);
    expect(r.totalInvestedRub).toBeCloseTo(660182.18, 2);
    expect(r.profitBeforeTaxRub).toBeCloseTo(315976.62, 1);
    expect(r.decomposition.fxRevaluationRub).toBeCloseTo(0, 2);
    expect(r.taxAmountRub).toBeCloseTo(41076.96, 1);
    expect(r.revalTaxRub).toBeCloseTo(0, 2);
    expect(r.taxSavedVsRegularRub).toBeCloseTo(0, 2);
    expect(r.annualYieldRubPct).toBeCloseTo(9.11, 2);
    expect(r.annualYieldFxPct).toBeCloseTo(9.11, 2);
    expect(r.holdingDays).toBe(1669);
    expect(r.fullYears).toBe(4);
  });

  it("G2 83.29 → 110 regular: прибыль 606 030.26, переоценка 211 078.45, НДФЛ 78 783.93, переоц. 27 440.20", () => {
    const r = calculateFxBond(params(110));
    expect(r.profitBeforeTaxRub).toBeCloseTo(606030.26, 1);
    expect(r.decomposition.fxRevaluationRub).toBeCloseTo(211078.45, 1);
    expect(r.taxAmountRub).toBeCloseTo(78783.93, 1);
    expect(r.revalTaxRub).toBeCloseTo(27440.20, 1);
    expect(r.annualYieldRubPct).toBeCloseTo(17.47, 2);
    expect(r.annualYieldFxPct).toBeCloseTo(8.44, 2);
  });

  it("G3 83.29 → 110 ldv: НДФЛ 22 036.62, переоценка 0, экономия 56 747.32, 19.35 %", () => {
    const r = calculateFxBond(params(110, "ldv"));
    expect(r.taxAmountRub).toBeCloseTo(22036.62, 1);
    expect(r.revalTaxRub).toBeCloseTo(0, 2);
    expect(r.taxSavedVsRegularRub).toBeCloseTo(56747.32, 1);
    expect(r.ldvExemptionUsedRub).toBeGreaterThan(0);
    expect(r.annualYieldRubPct).toBeCloseTo(19.35, 2);
    expect(r.annualYieldFxPct).toBeCloseTo(9.86, 2);
    expect(r.taxModeEffective).toBe("ldv");
  });

  it("G4 83.29 → 110 iis3: НДФЛ 0, экономия 78 783.93, 20.08 %, предупреждение < 5 лет", () => {
    const r = calculateFxBond(params(110, "iis3"));
    expect(r.taxAmountRub).toBeCloseTo(0, 2);
    expect(r.revalTaxRub).toBeCloseTo(0, 2);
    expect(r.taxSavedVsRegularRub).toBeCloseTo(78783.93, 1);
    expect(r.annualYieldRubPct).toBeCloseTo(20.08, 2);
    expect(r.annualYieldFxPct).toBeCloseTo(10.47, 2);
    expect(r.taxWarnings.some((w) => w.includes("5 лет"))).toBe(true);
  });

  it("G5 83.29 → 133.26 regular: прибыль 858 619.09, НДФЛ 111 620.48, переоц. 51 336.08", () => {
    const r = calculateFxBond(params(133.26));
    expect(r.profitBeforeTaxRub).toBeCloseTo(858619.09, 1);
    expect(r.decomposition.fxRevaluationRub).toBeCloseTo(394892.92, 1);
    expect(r.taxAmountRub).toBeCloseTo(111620.48, 1);
    expect(r.revalTaxRub).toBeCloseTo(51336.08, 1);
    expect(r.annualYieldRubPct).toBeCloseTo(24.75, 2);
    expect(r.annualYieldFxPct).toBeCloseTo(8.08, 2);
  });

  it("G6 83.29 → 70.80 regular: убыток по переоценке −98 703.47, НДФЛ 23 444.61, переоц. 0", () => {
    const r = calculateFxBond(params(70.8));
    expect(r.profitBeforeTaxRub).toBeCloseTo(180343.16, 1);
    expect(r.decomposition.fxRevaluationRub).toBeCloseTo(-98703.47, 1);
    expect(r.taxAmountRub).toBeCloseTo(23444.61, 1);
    expect(r.revalTaxRub).toBeCloseTo(0, 2);
    expect(r.annualYieldRubPct).toBeCloseTo(5.20, 2);
    expect(r.annualYieldFxPct).toBeCloseTo(9.59, 2);
  });

  it("алгебраическое тождество декомпозиции выполняется точно", () => {
    for (const rate of [70.8, 83.29, 110, 133.26]) {
      const r = calculateFxBond(params(rate));
      const d = r.decomposition;
      const sum = d.bodyFxPartRub + d.nkdFxPartRub + d.fxRevaluationRub + d.couponsRub - d.commissionsRub;
      expect(Math.abs(sum - r.profitBeforeTaxRub)).toBeLessThan(1e-6);
    }
  });
});

describe("bond-fx: налоги, границы, сценарии", () => {
  it("ЛДВ при сроке 2 полных года: taxModeEffective=regular и предупреждение", () => {
    const r = calculateFxBond({
      ...params(83.29, "ldv"),
      buyDate: "2026-12-18",
      sellDate: "2029-06-01",
    });
    expect(r.fullYears).toBe(2);
    expect(r.taxModeEffective).toBe("regular");
    expect(r.ldvExemptionUsedRub).toBe(0);
    expect(r.taxWarnings).toHaveLength(1);
  });

  it("ИИС-3 при прибыли > 30 млн ₽: превышение облагается шкалой sellYear", () => {
    const big = calculateFxBond({
      ...params(110, "iis3"),
      quantity: 100,
      faceValueFx: 100000,
    });
    expect(big.taxAmountRub).toBeGreaterThan(0);
    expect(big.taxSavedVsRegularRub).toBeGreaterThan(0);
  });

  it("fullHoldingYears учитывает ±1 день и месяцы", () => {
    expect(fullHoldingYears("2026-12-18", "2029-12-18")).toBe(3);
    expect(fullHoldingYears("2026-12-18", "2029-12-17")).toBe(2);
    expect(fullHoldingYears("2026-12-18", "2026-12-17")).toBe(0);
    expect(fullHoldingYears("bad", "2029-12-18")).toBe(0);
  });

  it("buildFxScenarios: 5 строк, курс растёт, итог монотонен", () => {
    const rows = buildFxScenarios(params(110));
    expect(rows).toHaveLength(5);
    expect(rows.map((row) => row.multiplier)).toEqual([0.85, 1, 1.15, 1.35, 1.6]);
    const rates = rows.map((row) => row.sellFxRate);
    expect(rates).toEqual([...rates].sort((a, b) => a - b));
    expect(rows[4]?.finalAmountRub ?? 0).toBeGreaterThan(rows[0]?.finalAmountRub ?? 0);
  });

  it("interpolateFxRate линеен и клампится в [0, 1]", () => {
    expect(interpolateFxRate("2026-12-18", "2026-12-18", "2031-07-14", 83.29, 110)).toBeCloseTo(83.29, 6);
    expect(interpolateFxRate("2031-07-14", "2026-12-18", "2031-07-14", 83.29, 110)).toBeCloseTo(110, 6);
    expect(interpolateFxRate("2020-01-01", "2026-12-18", "2031-07-14", 83.29, 110)).toBeCloseTo(83.29, 6);
    expect(interpolateFxRate("2035-01-01", "2026-12-18", "2031-07-14", 83.29, 110)).toBeCloseTo(110, 6);
  });

  it("isFxBond / isRubSettlementCurrency / UI_TEXT", () => {
    expect(isFxBond("USD")).toBe(true);
    expect(isFxBond("CNY")).toBe(true);
    expect(isFxBond("SUR")).toBe(false);
    expect(isFxBond("RUB")).toBe(false);
    expect(isFxBond(null)).toBe(false);
    expect(isRubSettlementCurrency("SUR")).toBe(true);
    expect(isRubSettlementCurrency(null)).toBe(true);
    expect(isRubSettlementCurrency("USD")).toBe(false);
    expect(BOND_FX_UI_TEXT.TAX_LDV).toContain("ЛДВ");
  });
});
