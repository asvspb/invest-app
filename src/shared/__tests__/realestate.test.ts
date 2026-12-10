import { describe, expect, it } from "vitest";
import { calculateRealestateInvestment } from "@shared/realestate";
import type { RealestateParams } from "@shared/realestate";

// Кейсы 1–7 из ТЗ (docs/ai/spec-realestate-calculator.md, раздел 🧪) — числа просчитаны
// вручную архитектором; тест фиксирует контракт, не текущее поведение.
const baseParams: RealestateParams = {
  purchasePrice: 10_000_000,
  buyCosts: 0,
  monthlyRent: 0,
  vacancyMonthsPerYear: 0,
  annualCosts: 0,
  appreciationPercent: 0,
  rentGrowthPercent: 0,
  sellCostsPercent: 0,
  horizonYears: 1,
  rentRegime: "npd",
  holdingCategory: "standard5y",
  hasPurchaseDocs: true,
  altRatePercent: 0,
};

describe("кейс 1 — базовый: НПД, ЛДВ-3, рост 5% (аренда + IRR + альтернатива)", () => {
  const r = calculateRealestateInvestment({
    ...baseParams,
    purchasePrice: 10_000_000,
    buyCosts: 200_000,
    monthlyRent: 50_000,
    vacancyMonthsPerYear: 1,
    annualCosts: 15_000,
    appreciationPercent: 5,
    sellCostsPercent: 2,
    horizonYears: 3,
    holdingCategory: "exempt3y",
    altRatePercent: 10,
  });

  it("аренда: gross/net 1-го года, yields, суммы", () => {
    expect(r.invested).toBe(10_200_000);
    expect(r.rentGrossPerYear1).toBe(550_000);
    expect(r.grossYieldPercent).toBeCloseTo(5.5, 4);
    expect(r.rentNetPerYear1).toBe(513_000);
    expect(r.netYieldPercent).toBeCloseTo(5.0294, 4);
    expect(r.rentNetTotal).toBe(1_539_000);
    expect(r.rentTaxTotal).toBe(66_000);
    expect(r.operatingTotal).toBe(45_000);
    expect(r.rentRegimeUsed).toBe("npd");
    expect(r.years).toHaveLength(3);
  });

  it("продажа: цена, ЛДВ, расходы, на руки", () => {
    expect(r.sellPrice).toBeCloseTo(11_576_250, 2);
    expect(r.saleTax.isExempt).toBe(true);
    expect(r.saleTax.taxAmount).toBe(0);
    expect(r.saleCosts).toBeCloseTo(231_525, 2);
    expect(r.saleProceeds).toBeCloseTo(11_344_725, 2);
  });

  it("итог: общий доход, IRR, альтернатива", () => {
    expect(r.totalProfit).toBeCloseTo(2_683_725, 2);
    expect(r.irrPercent).toBeCloseTo(8.47, 1);
    expect(r.altFinal).toBeCloseTo(13_576_200, 2);
    expect(r.altDelta).toBeCloseTo(-692_475, 2);
  });
});

describe("кейс 2 — налог с продажи, вычет 1 млн, T = 1", () => {
  const r = calculateRealestateInvestment({
    ...baseParams,
    appreciationPercent: 20,
    horizonYears: 1,
    hasPurchaseDocs: false,
  });

  it("база = цена продажи минус вычет 1 000 000", () => {
    expect(r.sellPrice).toBeCloseTo(12_000_000, 2);
    expect(r.saleTax.isExempt).toBe(false);
    expect(r.saleTax.holdingYears).toBe(1);
    expect(r.saleTax.deductionApplied).toBe(1_000_000);
    expect(r.saleTax.taxableIncome).toBe(11_000_000);
    expect(r.saleTax.taxAmount).toBe(1_602_000);
  });

  it("на руки, общий доход, IRR = 3,98%", () => {
    expect(r.saleProceeds).toBeCloseTo(10_398_000, 2);
    expect(r.totalProfit).toBeCloseTo(398_000, 2);
    expect(r.irrPercent).toBeCloseTo(3.98, 2);
  });
});

describe("кейс 3 — убыток при продаже → налог 0; НДФЛ-аренда; 5 лет", () => {
  const r = calculateRealestateInvestment({
    ...baseParams,
    monthlyRent: 100_000,
    annualCosts: 30_000,
    appreciationPercent: -10,
    horizonYears: 3,
    rentRegime: "ndfl",
  });

  it("продажа в убыток: база 0, налог 0", () => {
    expect(r.sellPrice).toBeCloseTo(7_290_000, 2);
    expect(r.saleTax.isExempt).toBe(false);
    expect(r.saleTax.taxableIncome).toBe(0);
    expect(r.saleTax.taxAmount).toBe(0);
  });

  it("аренда по НДФЛ 13% и итоги", () => {
    expect(r.years[0]?.gross).toBe(1_200_000);
    expect(r.years[0]?.tax).toBe(156_000);
    expect(r.years[0]?.net).toBe(1_014_000);
    expect(r.rentNetTotal).toBe(3_042_000);
    expect(r.totalProfit).toBeCloseTo(332_000, 2);
    expect(r.grossYieldPercent).toBeCloseTo(12, 4);
    expect(r.netYieldPercent).toBeCloseTo(10.14, 4);
    expect(r.rentRegimeUsed).toBe("ndfl");
  });
});

describe("кейс 4 — лимит НПД → автоматический НДФЛ", () => {
  const r = calculateRealestateInvestment({
    ...baseParams,
    purchasePrice: 20_000_000,
    monthlyRent: 250_000,
    horizonYears: 1,
  });

  it("год свыше 2,4 млн ₽ считается помесячно (9 мес НПД + 3 мес НДФЛ)", () => {
    expect(r.years[0]?.gross).toBe(3_000_000);
    expect(r.years[0]?.tax).toBe(187_500);
    expect(r.years[0]?.net).toBe(2_812_500);
    expect(r.rentRegimeUsed).toBe("ndfl");
  });

  it("продажа без прибыли: база 0 по расходам, yields", () => {
    expect(r.saleTax.taxableIncome).toBe(0);
    expect(r.saleTax.taxAmount).toBe(0);
    expect(r.grossYieldPercent).toBeCloseTo(15, 4);
    expect(r.netYieldPercent).toBeCloseTo(14.0625, 4);
  });
});

describe("кейс 5 — индексация аренды +10%/год, T = 2", () => {
  const r = calculateRealestateInvestment({
    ...baseParams,
    monthlyRent: 50_000,
    rentGrowthPercent: 10,
    horizonYears: 2,
    holdingCategory: "exempt3y",
  });

  it("годы индексируются, НПД 4% по каждому году", () => {
    expect(r.years[0]?.gross).toBe(600_000);
    expect(r.years[0]?.tax).toBe(24_000);
    expect(r.years[0]?.net).toBe(576_000);
    expect(r.years[1]?.gross).toBeCloseTo(660_000, 2);
    expect(r.years[1]?.tax).toBeCloseTo(26_400, 2);
    expect(r.years[1]?.net).toBeCloseTo(633_600, 2);
  });

  it("итог и IRR ≈ 6,05%", () => {
    expect(r.rentNetTotal).toBeCloseTo(1_209_600, 2);
    expect(r.totalProfit).toBeCloseTo(1_209_600, 2);
    expect(r.irrPercent).toBeCloseTo(6.05, 1);
  });
});

describe("кейс 6 — edge: vacancy = 12 (аренды нет), clamp в ядре", () => {
  it("gross 0, net = −annualCosts, netYield отрицательный", () => {
    const r = calculateRealestateInvestment({
      ...baseParams,
      vacancyMonthsPerYear: 12,
      annualCosts: 120_000,
    });
    expect(r.years[0]?.gross).toBe(0);
    expect(r.years[0]?.net).toBe(-120_000);
    expect(r.netYieldPercent).toBeLessThan(0);
    expect(r.rentRegimeUsed).toBe("npd");
  });

  it("vacancy 15 (> 12) обрезается до 12", () => {
    const r = calculateRealestateInvestment({
      ...baseParams,
      vacancyMonthsPerYear: 15,
      annualCosts: 10_000,
    });
    expect(r.years[0]?.gross).toBe(0);
    expect(r.years[0]?.net).toBe(-10_000);
  });
});

describe("кейс 7 — edge: все потоки отрицательные → IRR не существует (NaN)", () => {
  const r = calculateRealestateInvestment({
    ...baseParams,
    appreciationPercent: -90,
    annualCosts: 2_000_000,
    horizonYears: 1,
  });

  it("irrPercent = NaN, расчёт не падает", () => {
    expect(r.sellPrice).toBeCloseTo(1_000_000, 2);
    expect(r.totalProfit).toBeLessThan(0);
    expect(Number.isNaN(r.irrPercent)).toBe(true);
  });
});

describe("кейс 8 — помесячное срабатывание порога НПД 2,4 млн ₽ (422-ФЗ)", () => {
  it("ровно 200 000 ₽/мес × 12 = 2 400 000 ₽/год → НПД 96 000 ₽", () => {
    const r = calculateRealestateInvestment({
      ...baseParams,
      monthlyRent: 200_000,
      vacancyMonthsPerYear: 0,
      rentGrowthPercent: 0,
      horizonYears: 1,
      rentRegime: "npd",
    });
    expect(r.rentTaxTotal).toBe(96_000);
    expect(r.rentRegimeUsed).toBe("npd");
  });

  it("200 001 ₽/мес × 12 = 2 400 012 ₽/год → 11 мес НПД + 1 мес НДФЛ = 114 000.57 ₽", () => {
    const r = calculateRealestateInvestment({
      ...baseParams,
      monthlyRent: 200_001,
      vacancyMonthsPerYear: 0,
      rentGrowthPercent: 0,
      horizonYears: 1,
      rentRegime: "npd",
    });
    expect(r.rentTaxTotal).toBeCloseTo(114_000.57, 2);
    expect(r.rentRegimeUsed).toBe("ndfl");
  });

  it("250 000 ₽/мес × 12 = 3 000 000 ₽/год → 9 мес НПД + 3 мес НДФЛ = 187 500 ₽", () => {
    const r = calculateRealestateInvestment({
      ...baseParams,
      monthlyRent: 250_000,
      vacancyMonthsPerYear: 0,
      rentGrowthPercent: 0,
      horizonYears: 1,
      rentRegime: "npd",
    });
    expect(r.rentTaxTotal).toBe(187_500);
    expect(r.rentRegimeUsed).toBe("ndfl");
  });

  it("1 активный месяц (vacancy=11) по 2 500 000 ₽ → весь доход под НДФЛ = 327 000 ₽", () => {
    const r = calculateRealestateInvestment({
      ...baseParams,
      monthlyRent: 2_500_000,
      vacancyMonthsPerYear: 11,
      rentGrowthPercent: 0,
      horizonYears: 1,
      rentRegime: "npd",
    });
    expect(r.rentTaxTotal).toBe(327_000);
    expect(r.rentRegimeUsed).toBe("ndfl");
  });
});
