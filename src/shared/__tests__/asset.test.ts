import { describe, expect, it } from "vitest";
import { calculateAssetRoundTrip, calculatePropertyTax } from "@shared/asset";
import type { AssetRoundTripParams } from "@shared/types";

const THREE_YEARS_DAYS = 365 * 3;

describe("calculatePropertyTax — льгота 3 года (ст. 217 п.17.1)", () => {
  it("ровно 3 года освобождает доход", () => {
    const r = calculatePropertyTax(1_500_000, 1_000_000, true, THREE_YEARS_DAYS);
    expect(r.isExempt).toBe(true);
    expect(r.taxAmount).toBe(0);
  });

  it("на день меньше — льготы нет", () => {
    const r = calculatePropertyTax(1_500_000, 1_000_000, true, THREE_YEARS_DAYS - 1);
    expect(r.isExempt).toBe(false);
    expect(r.taxableIncome).toBe(500_000);
    expect(r.taxAmount).toBe(65_000);
  });
});

describe("calculatePropertyTax — вычет 250 000 и убыток (ст. 220)", () => {
  it("без документов база — выручка минус 250 000", () => {
    const r = calculatePropertyTax(300_000, 0, false, 100);
    expect(r.deductionApplied).toBe(250_000);
    expect(r.taxableIncome).toBe(50_000);
    expect(r.taxAmount).toBe(6_500);
  });

  it("выручка ниже вычета — налога нет", () => {
    expect(calculatePropertyTax(200_000, 0, false, 100).taxAmount).toBe(0);
  });

  it("продажа дешевле покупки — база 0", () => {
    const r = calculatePropertyTax(800_000, 1_000_000, true, 100);
    expect(r.taxableIncome).toBe(0);
    expect(r.taxAmount).toBe(0);
  });
});

const baseParams: AssetRoundTripParams = {
  amount: 100_000,
  buyPrice: 82.5,
  sellPrice: 77.5,
  refPrice: 0,
  holdPeriod: 1,
  hasPurchaseDocs: true,
};

describe("calculateAssetRoundTrip — круговая сделка без эталона", () => {
  it("считает юниты, выручку и убыток", () => {
    const r = calculateAssetRoundTrip(baseParams);
    expect(r.units).toBeCloseTo(1_212.1212, 4);
    expect(r.rubAfterSell).toBeCloseTo(93_939.39, 2);
    expect(r.profit).toBeCloseTo(-6_060.61, 2);
  });

  it("при refPrice = 0 все спреды нулевые", () => {
    const r = calculateAssetRoundTrip(baseParams);
    expect(r.spreadBuy).toBe(0);
    expect(r.spreadSell).toBe(0);
    expect(r.totalSpread).toBe(0);
    expect(r.marginTotal).toBe(0);
  });
});

describe("calculateAssetRoundTrip — спреды к эталонной цене", () => {
  const r = calculateAssetRoundTrip({
    ...baseParams,
    buyPrice: 84.2239,
    sellPrice: 82.5561,
    refPrice: 83.39,
  });

  it("отклонение каждой стороны 0.8339 ₽", () => {
    expect(r.spreadBuy).toBeCloseTo(0.8339, 4);
    expect(r.spreadSell).toBeCloseTo(0.8339, 4);
  });

  it("маржи по 1% и суммарно 2%", () => {
    expect(r.marginBuy).toBeCloseTo(1, 4);
    expect(r.marginSell).toBeCloseTo(1, 4);
    expect(r.marginTotal).toBeCloseTo(2, 4);
  });
});

describe("TD-39: санитизация calculateAssetRoundTrip", () => {
  const finiteNumbers = (obj: Record<string, unknown>): void => {
    for (const value of Object.values(obj)) {
      if (typeof value === "number") expect(Number.isFinite(value)).toBe(true);
    }
  };
  it("amount = 0 → все нули без NaN", () => {
    const r = calculateAssetRoundTrip({ ...baseParams, amount: 0, buyPrice: 100, sellPrice: 110, holdPeriod: 365 });
    expect(r.units).toBe(0);
    expect(r.profit).toBe(0);
    expect(r.periodYield).toBe(0);
    expect(r.yearlyYield).toBe(0);
    expect(r.finalAmount).toBe(0);
    finiteNumbers(r as unknown as Record<string, unknown>);
  });
  it("buyPrice = 0 и holdPeriod = 0 → все нули без Infinity/NaN", () => {
    const r = calculateAssetRoundTrip({ ...baseParams, amount: 100_000, buyPrice: 0, sellPrice: 110, holdPeriod: 0 });
    expect(r.units).toBe(0);
    expect(r.rubAfterSell).toBe(0);
    expect(r.profit).toBe(0);
    expect(r.periodYield).toBe(0);
    expect(r.yearlyYield).toBe(0);
    expect(r.finalAmount).toBe(0);
    finiteNumbers(r as unknown as Record<string, unknown>);
  });
  it("sellPrice = 0 → честный убыток −100 %", () => {
    const r = calculateAssetRoundTrip({ ...baseParams, amount: 100_000, buyPrice: 100, sellPrice: 0, holdPeriod: 365 });
    expect(r.rubAfterSell).toBe(0);
    expect(r.profit).toBe(-100_000);
    expect(r.periodYield).toBe(-100);
    expect(r.yearlyYield).toBe(-100);
    finiteNumbers(r as unknown as Record<string, unknown>);
  });
});
