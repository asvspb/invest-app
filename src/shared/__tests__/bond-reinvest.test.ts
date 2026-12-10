import { describe, expect, it } from "vitest";
import { calculateBondV2, type BondParamsV2 } from "../bonds-v2";
import type { BondReinvestConfig } from "../bond-reinvest";

const coupon = (date: string, valueRub: number) => ({ date, valueRub });

const CASE1_COUPONS = ["2026-07-02", "2027-01-01", "2027-07-02", "2028-01-01"]
  .map((date) => coupon(date, 80));

const CASE2_COUPONS = [
  "2026-07-01", "2027-01-01", "2027-07-01", "2028-01-01", "2028-07-01",
  "2029-01-01", "2029-07-01", "2030-01-01", "2030-07-01", "2031-01-01",
].map((date) => coupon(date, 50));

function case1(noTax: boolean, reinvest?: BondReinvestConfig): BondParamsV2 {
  return {
    quantity: 10,
    faceValue: 1000,
    buyPricePercent: 100,
    sellPricePercent: 100,
    buyDate: "2026-01-01",
    sellDate: "2028-01-01",
    coupons: CASE1_COUPONS.map((c) => ({ ...c })),
    buyNkd: 0,
    sellNkd: 0,
    brokerCommissionPercent: 0,
    noTax,
    showDetails: true,
    ...(reinvest ? { reinvest } : {}),
  };
}

function case2(
  shift: number,
  noTax = true,
  commission = 0,
  sellDate = "2031-01-01",
  sellPricePercent = 100,
  mode: "same_bond" | "buffer" = "same_bond",
): BondParamsV2 {
  return {
    quantity: 100,
    faceValue: 1000,
    buyPricePercent: 80,
    sellPricePercent,
    buyDate: "2026-01-01",
    sellDate,
    coupons: CASE2_COUPONS.map((c) => ({ ...c })),
    buyNkd: 0,
    sellNkd: 0,
    brokerCommissionPercent: commission,
    noTax,
    showDetails: true,
    reinvest: { mode, reinvestRatePercent: 14, yieldShiftPp: shift },
  };
}

describe("кейс 1: XIRR и денежный буфер (ИИС-3 vs брокер)", () => {
  it("база: annualYield 16,00%, XIRR ≈ 16,64%", () => {
    const base = calculateBondV2(case1(true));
    expect(base.totalInvested).toBeCloseTo(10000, 2);
    expect(base.totalCoupons).toBeCloseTo(3200, 2);
    expect(base.finalAmount).toBeCloseTo(13200, 2);
    expect(base.annualYieldPercent).toBeCloseTo(16, 2);
    expect(base.xirrPercent).not.toBeNull();
    expect(base.xirrPercent ?? 0).toBeCloseTo(16.64, 1);
  });

  it("noTax: buffer 14% → доход буфера ≈ 340,24 ₽", () => {
    const r = calculateBondV2(case1(true, { mode: "buffer", reinvestRatePercent: 14, yieldShiftPp: 0 }));
    const rv = r.reinvest;
    expect(rv).toBeDefined();
    if (!rv) return;
    expect(rv.mode).toBe("buffer");
    expect(rv.bufferInterestGross).toBeCloseTo(340.24, 1);
    expect(rv.finalAmount).toBeCloseTo(13540.24, 1);
    expect(rv.effectRub).toBeCloseTo(340.24, 1);
    expect(rv.effectiveAnnualYieldPercent).toBeCloseTo(16.36, 1);
  });

  it("брокер 13%: buffer даёт чистый ≈ 257,14 ₽", () => {
    const r = calculateBondV2(case1(false, { mode: "buffer", reinvestRatePercent: 14, yieldShiftPp: 0 }));
    const rv = r.reinvest;
    expect(r.finalAmount).toBeCloseTo(12784, 2);
    expect(rv).toBeDefined();
    if (!rv) return;
    expect(rv.finalAmount).toBeCloseTo(13041.14, 1);
  });

  it("buffer при ставке 0% не меняет итог и даёт effectYieldPp = 0", () => {
    const r = calculateBondV2(case1(true, { mode: "buffer", reinvestRatePercent: 0, yieldShiftPp: 0 }));
    const rv = r.reinvest;
    expect(rv).toBeDefined();
    if (!rv) return;
    expect(rv.effectRub).toBeCloseTo(0, 6);
    expect(rv.finalAmount).toBeCloseTo(r.finalAmount, 6);
    expect(rv.effectYieldPp).toBeCloseTo(0, 6);
  });

  it("buffer при ставке 8% и 14% даёт положительный effectYieldPp в CAGR-шкале", () => {
    const r8 = calculateBondV2(case1(true, { mode: "buffer", reinvestRatePercent: 8, yieldShiftPp: 0 }));
    expect(r8.reinvest?.effectRub ?? 0).toBeCloseTo(193.46, 1);
    expect(r8.reinvest?.effectYieldPp ?? 0).toBeCloseTo(0.8389, 3);

    const r14 = calculateBondV2(case1(true, { mode: "buffer", reinvestRatePercent: 14, yieldShiftPp: 0 }));
    expect(r14.reinvest?.effectRub ?? 0).toBeCloseTo(340.24, 1);
    expect(r14.reinvest?.effectYieldPp ?? 0).toBeCloseTo(1.4713, 3);
  });

  it("same_bond даёт положительный effectYieldPp в CAGR-шкале", () => {
    const r = calculateBondV2(case1(true, { mode: "same_bond", reinvestRatePercent: 0, yieldShiftPp: 0 }));
    expect(r.reinvest?.effectRub ?? 0).toBeCloseTo(240.22, 1);
    expect(r.reinvest?.effectYieldPp ?? 0).toBeCloseTo(1.0407, 3);
  });

  it("нетто-купон брокера в реинвесте меньше ИИС-3", () => {
    const iis = calculateBondV2(case1(true, { mode: "buffer", reinvestRatePercent: 14, yieldShiftPp: 0 }));
    const broker = calculateBondV2(case1(false, { mode: "buffer", reinvestRatePercent: 14, yieldShiftPp: 0 }));
    expect(iis.reinvest?.effectRub ?? 0).toBeGreaterThan(broker.reinvest?.effectRub ?? 0);
  });
});

describe("кейс 2: длинная ОФЗ-ПД, просадка +3 п.п. до погашения", () => {
  it("baseYtm ≈ 16,59%, без реинвеста финал 150 000", () => {
    expect(calculateBondV2({ ...case2(0), reinvest: undefined }).finalAmount).toBeCloseTo(150000, 2);
    expect(calculateBondV2(case2(0)).reinvest?.baseYtmPercent ?? 0).toBeCloseTo(16.59, 1);
  });

  it("same_bond сдвиг 0: 63 шт., остаток ≈ 9 044,50 ₽", () => {
    const r = calculateBondV2(case2(0));
    const rv = r.reinvest;
    expect(rv).toBeDefined();
    if (!rv) return;
    expect(rv.extraQuantity).toBe(63);
    expect(rv.endingCashBuffer).toBeCloseTo(9044.5, 0);
    expect(rv.finalAmount).toBeCloseTo(172044.5, 0);
  });

  it("same_bond сдвиг +3: докупает больше, финал выше", () => {
    const r0 = calculateBondV2(case2(0));
    const r3 = calculateBondV2(case2(3));
    const rv3 = r3.reinvest;
    expect(rv3).toBeDefined();
    if (!rv3) return;
    expect(rv3.extraQuantity).toBe(68);
    expect(rv3.endingCashBuffer).toBeCloseTo(8591.34, 0);
    expect(rv3.finalAmount).toBeCloseTo(176591.34, 0);
    expect(rv3.finalAmount).toBeGreaterThan(r0.reinvest?.finalAmount ?? 0);
  });
});

describe("кейс 3: досрочная продажа на просадке", () => {
  it("буфер выигрывает у same_bond +3 при глубокой просадке выхода", () => {
    const buffer = calculateBondV2(case2(0, true, 0, "2028-01-01", 72, "buffer"));
    const same = calculateBondV2(case2(3, true, 0, "2028-01-01", 72, "same_bond"));
    expect(buffer.reinvest?.effectRub ?? 0).toBeGreaterThan(0);
    expect(buffer.reinvest?.finalAmount ?? 0).toBeGreaterThan(same.reinvest?.finalAmount ?? 0);
  });
});

describe("кейс 4: денежная сверка и комиссии", () => {
  it("finalAmount совпадает с компонентами денежного потока (±1e-6)", () => {
    const commission = 0.3;
    const r = calculateBondV2(case2(2, false, commission));
    const rv = r.reinvest;
    expect(rv).toBeDefined();
    if (!rv) return;

    const buyGross = rv.events
      .filter((event) => event.type === "reinvest")
      .reduce((sum, event) => sum + (-event.amount) / (1 + commission / 100), 0);
    const sellClean = 1000 * 100 / 100;
    const sellNkd = 0;
    const quantityExtra = rv.extraQuantity;
    const totalPriceDiff = r.priceDiff + quantityExtra * sellClean - buyGross;
    const totalNkdDiff = r.nkdDiff + quantityExtra * sellNkd;
    const totalCommissions = r.totalCommission + rv.extraCommissions;
    const yearTaxTotal = r.taxAmount + rv.extraTaxAmount;
    const expected = r.totalInvested + r.totalCoupons + rv.extraCouponsGross
      + totalPriceDiff + totalNkdDiff - totalCommissions - yearTaxTotal;
    expect(rv.finalAmount).toBeCloseTo(expected, 6);
  });
});

describe("граничные случаи", () => {
  it("дисконтная бумага без купонов: эффект 0, финал равен базе", () => {
    const r = calculateBondV2({
      quantity: 10,
      faceValue: 1000,
      buyPricePercent: 80,
      sellPricePercent: 100,
      buyDate: "2026-01-01",
      sellDate: "2027-01-01",
      coupons: [],
      buyNkd: 0,
      sellNkd: 0,
      brokerCommissionPercent: 0,
      noTax: false,
      showDetails: true,
      reinvest: { mode: "buffer", reinvestRatePercent: 14, yieldShiftPp: 0 },
    });
    expect(r.reinvest?.extraQuantity ?? -1).toBe(0);
    expect(r.reinvest?.effectRub ?? -1).toBeCloseTo(0, 6);
    expect(r.reinvest?.finalAmount ?? -1).toBeCloseTo(r.finalAmount, 6);
    expect(r.xirrPercent).not.toBeNull();
  });

  it("mode none не создаёт блок реинвестирования", () => {
    const r = calculateBondV2(case1(true, { mode: "none", reinvestRatePercent: 0, yieldShiftPp: 0 }));
    expect(r.reinvest).toBeUndefined();
  });

  it("сдвиг ниже нуля клэмпится к 0%, без NaN", () => {
    const rv = calculateBondV2(case2(-20)).reinvest;
    if (!rv) throw new Error("reinvest missing");
    expect([rv.appliedRatePercent, Number.isFinite(rv.finalAmount), Number.isFinite(rv.effectiveAnnualYieldPercent)]).toEqual([0, true, true]);
  });

  it("купон меньше цены бумаги: докупок нет, эффект 0", () => {
    const base = case1(true, { mode: "same_bond", reinvestRatePercent: 0, yieldShiftPp: 0 });
    const rv = calculateBondV2({ ...base, quantity: 1, coupons: base.coupons.map((c) => ({ ...c, valueRub: 5 })) }).reinvest;
    if (!rv) throw new Error("reinvest missing");
    expect(rv.extraQuantity).toBe(0);
    expect(rv.effectRub).toBeCloseTo(0, 6);
  });
});
