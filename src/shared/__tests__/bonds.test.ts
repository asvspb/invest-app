import { describe, expect, it } from "vitest";
import { calculateBond, type BondParams } from "../bonds";

/** Defaults mirror the spec table: 10 bonds, 16% coupon twice a year, no fees. */
function makeParams(overrides: Partial<BondParams> = {}): BondParams {
  return {
    quantity: 10,
    faceValue: 1000,
    buyPricePercent: 100,
    sellPricePercent: 100,
    couponRate: 16,
    couponsPerYear: 2,
    holdingMonths: 12,
    buyNkd: 0,
    sellNkd: 0,
    brokerCommissionPercent: 0,
    noTax: false,
    showDetails: false,
    ...overrides,
  };
}

describe("calculateBond", () => {
  it("кейс 1: 2 выплаты в год, 12 мес., НДФЛ 13%", () => {
    const r = calculateBond(makeParams({ quantity: 10, couponRate: 16, couponsPerYear: 2 }));
    expect(r.totalCoupons).toBeCloseTo(1600, 2);
    expect(r.profitBeforeTax).toBeCloseTo(1600, 2);
    expect(r.taxAmount).toBeCloseTo(208, 2);
    expect(r.netProfit).toBeCloseTo(1392, 2);
    expect(r.finalAmount).toBeCloseTo(11392, 2);
    expect(r.periodYieldPercent).toBeCloseTo(13.92, 2);
    expect(r.annualYieldPercent).toBeCloseTo(13.92, 2);
  });

  it("кейс 2: 1 выплата в год, 24 мес.", () => {
    const r = calculateBond(
      makeParams({ quantity: 50, couponRate: 14, couponsPerYear: 1, holdingMonths: 24 }),
    );
    expect(r.couponCount).toBe(2);
    expect(r.profitBeforeTax).toBeCloseTo(14000, 2);
    expect(r.taxAmount).toBeCloseTo(1820, 2);
    expect(r.finalAmount).toBeCloseTo(62180, 2);
    expect(r.periodYieldPercent).toBeCloseTo(24.36, 2);
    expect(r.annualYieldPercent).toBeCloseTo(12.18, 2);
  });

  it("кейс 3: 4 выплаты в год, 9 мес.", () => {
    const r = calculateBond(
      makeParams({ quantity: 20, couponRate: 12, couponsPerYear: 4, holdingMonths: 9 }),
    );
    expect(r.couponCount).toBe(3);
    expect(r.profitBeforeTax).toBeCloseTo(1800, 2);
    expect(r.taxAmount).toBeCloseTo(234, 2);
    expect(r.finalAmount).toBeCloseTo(21566, 2);
    expect(r.periodYieldPercent).toBeCloseTo(7.83, 2);
    expect(r.annualYieldPercent).toBeCloseTo(10.44, 2);
  });

  it("кейс 4: покупка с дисконтом к номиналу", () => {
    const r = calculateBond(
      makeParams({ quantity: 10, buyPricePercent: 90, couponRate: 10 }),
    );
    expect(r.priceDiff).toBeCloseTo(1000, 2);
    expect(r.profitBeforeTax).toBeCloseTo(2000, 2);
    expect(r.taxAmount).toBeCloseTo(260, 2);
    expect(r.finalAmount).toBeCloseTo(10740, 2);
    expect(r.periodYieldPercent).toBeCloseTo(19.33, 2);
  });

  it("кейс 5: покупка с премией к номиналу", () => {
    const r = calculateBond(
      makeParams({ quantity: 10, buyPricePercent: 105, couponRate: 18 }),
    );
    expect(r.priceDiff).toBeCloseTo(-500, 2);
    expect(r.profitBeforeTax).toBeCloseTo(1300, 2);
    expect(r.taxAmount).toBeCloseTo(169, 2);
    expect(r.finalAmount).toBeCloseTo(11631, 2);
    expect(r.periodYieldPercent).toBeCloseTo(10.77, 2);
  });

  it("кейс 6: убыток — налог 0", () => {
    const r = calculateBond(
      makeParams({ quantity: 10, sellPricePercent: 80, couponRate: 10 }),
    );
    expect(r.profitBeforeTax).toBeCloseTo(-1000, 2);
    expect(r.taxableBase).toBe(0);
    expect(r.taxAmount).toBe(0);
    expect(r.netProfit).toBeCloseTo(-1000, 2);
    expect(r.finalAmount).toBeCloseTo(9000, 2);
    expect(r.periodYieldPercent).toBeCloseTo(-10, 2);
  });

  it("кейс 7: НКД при покупке и продаже", () => {
    const r = calculateBond(
      makeParams({
        quantity: 10,
        buyPricePercent: 98,
        couponRate: 16,
        buyNkd: 25,
        sellNkd: 15,
      }),
    );
    expect(r.nkdDiff).toBeCloseTo(-100, 2);
    expect(r.profitBeforeTax).toBeCloseTo(1700, 2);
    expect(r.taxAmount).toBeCloseTo(221, 2);
    expect(r.finalAmount).toBeCloseTo(11529, 2);
    expect(r.periodYieldPercent).toBeCloseTo(14.72, 2);
  });

  it("кейс 8: комиссия брокера 0,3% на обе сделки", () => {
    const r = calculateBond(
      makeParams({ quantity: 100, couponRate: 16, brokerCommissionPercent: 0.3 }),
    );
    expect(r.totalCommission).toBeCloseTo(600, 2);
    expect(r.profitBeforeTax).toBeCloseTo(15400, 2);
    expect(r.taxAmount).toBeCloseTo(2002, 2);
    expect(r.finalAmount).toBeCloseTo(113698, 2);
    expect(r.periodYieldPercent).toBeCloseTo(13.36, 2);
  });

  it("кейс 9: прогрессивный налог выше порога 2,4 млн", () => {
    const r = calculateBond(
      makeParams({ quantity: 20000, couponRate: 15 }),
    );
    expect(r.totalCoupons).toBeCloseTo(3000000, 2);
    expect(r.profitBeforeTax).toBeCloseTo(3000000, 2);
    expect(r.taxAmount).toBeCloseTo(402000, 2);
    expect(r.netProfit).toBeCloseTo(2598000, 2);
    expect(r.finalAmount).toBeCloseTo(22598000, 2);
    expect(r.periodYieldPercent).toBeCloseTo(12.99, 2);
  });

  it("дисконтная бумага: couponRate 0 даёт только курсовую разницу", () => {
    const r = calculateBond(
      makeParams({ quantity: 10, buyPricePercent: 90, couponRate: 0 }),
    );
    expect(r.totalCoupons).toBe(0);
    expect(r.couponCount).toBe(0);
    expect(r.profitBeforeTax).toBeCloseTo(1000, 2);
    expect(r.taxAmount).toBeCloseTo(130, 2);
    expect(r.finalAmount).toBeCloseTo(9870, 2);
  });

  it("noTax отключает НДФЛ", () => {
    const r = calculateBond(makeParams({ noTax: true }));
    expect(r.taxAmount).toBe(0);
    expect(r.netProfit).toBeCloseTo(1600, 2);
    expect(r.finalAmount).toBeCloseTo(11600, 2);
  });

  it("showDetails собирает купоны, продажу и строку НДФЛ", () => {
    const r = calculateBond(makeParams({ showDetails: true }));
    expect(r.events).toHaveLength(r.couponCount + 2);
    expect(r.events[0]?.type).toBe("coupon");
    expect(r.events[r.events.length - 2]?.type).toBe("sell");
    expect(r.events[r.events.length - 1]?.type).toBe("tax");
    expect(r.events[r.events.length - 1]?.cumulativeCashflow).toBeCloseTo(r.netProfit, 2);
  });

  it("showDetails=false не собирает события", () => {
    const r = calculateBond(makeParams({ showDetails: false }));
    expect(r.events).toHaveLength(0);
  });

  it("нулевой срок: купонов нет, годовая доходность 0 без NaN", () => {
    const r = calculateBond(makeParams({ holdingMonths: 0 }));
    expect(r.couponCount).toBe(0);
    expect(r.totalCoupons).toBe(0);
    expect(r.annualYieldPercent).toBe(0);
    expect(Number.isNaN(r.annualYieldPercent)).toBe(false);
  });
});
