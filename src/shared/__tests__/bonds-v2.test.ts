import { describe, expect, it } from "vitest";
import {
  calculateBondV2,
  type BondParamsV2,
} from "../bonds-v2";
import { generateCouponSchedule } from "../bond-schedule";

function coupon(date: string, valueRub: number) {
  return { date, valueRub };
}

function makeParams(overrides: Partial<BondParamsV2> = {}): BondParamsV2 {
  return {
    quantity: 10,
    faceValue: 1000,
    buyPricePercent: 100,
    sellPricePercent: 100,
    buyDate: "2026-01-01",
    sellDate: "2026-12-31",
    coupons: [],
    buyNkd: 0,
    sellNkd: 0,
    brokerCommissionPercent: 0,
    noTax: false,
    showDetails: false,
    ...overrides,
  };
}

describe("calculateBondV2", () => {
  it("кейс 1: один год — сверка с v1", () => {
    const r = calculateBondV2(makeParams({
      coupons: [coupon("2026-06-30", 80), coupon("2026-12-30", 80)],
    }));
    expect(r.totalCoupons).toBeCloseTo(1600, 2);
    expect(r.profitBeforeTax).toBeCloseTo(1600, 2);
    expect(r.taxAmount).toBeCloseTo(208, 2);
    expect(r.finalAmount).toBeCloseTo(11392, 2);
  });

  it("кейс 2: два года — налог делится по годам", () => {
    const r = calculateBondV2(makeParams({
      buyDate: "2026-01-01",
      sellDate: "2027-12-31",
      coupons: [
        coupon("2026-06-30", 80),
        coupon("2027-03-31", 80),
        coupon("2027-06-30", 80),
        coupon("2027-09-30", 80),
      ],
    }));
    expect(r.profitBeforeTax).toBeCloseTo(3200, 2);
    expect(r.yearTaxes.map((y) => y.taxAmount)).toEqual([104, 312]);
    expect(r.taxAmount).toBeCloseTo(416, 2);
    expect(r.finalAmount).toBeCloseTo(12784, 2);
  });

  it("кейс 3: 3 млн суммарно, но ≤2,4 млн в каждом году — 390 тыс., а не 402 тыс.", () => {
    const r = calculateBondV2(makeParams({
      quantity: 20000,
      buyDate: "2026-01-01",
      sellDate: "2027-12-31",
      coupons: [coupon("2026-12-01", 75), coupon("2027-12-01", 75)],
    }));
    expect(r.yearTaxes.map((y) => y.taxableBase)).toEqual([1500000, 1500000]);
    expect(r.taxAmount).toBeCloseTo(390000, 2);
    expect(r.finalAmount).toBeCloseTo(22610000, 2);
  });

  it("кейс 4: порог 2,4 млн в каждом году", () => {
    const r = calculateBondV2(makeParams({
      quantity: 40000,
      buyDate: "2026-01-01",
      sellDate: "2027-12-31",
      coupons: [coupon("2026-12-01", 75), coupon("2027-06-01", 75)],
    }));
    expect(r.yearTaxes.map((y) => y.taxAmount)).toEqual([402000, 402000]);
    expect(r.taxAmount).toBeCloseTo(804000, 2);
    expect(r.finalAmount).toBeCloseTo(45196000, 2);
  });

  it("кейс 5: убыточный год не переносится", () => {
    const r = calculateBondV2(makeParams({
      sellPricePercent: 85,
      buyDate: "2026-01-01",
      sellDate: "2027-12-31",
      coupons: [coupon("2026-12-01", 100), coupon("2027-06-01", 50)],
    }));
    expect(r.profitBeforeTax).toBeCloseTo(0, 2);
    expect(r.yearTaxes.map((y) => y.taxAmount)).toEqual([130, 0]);
    expect(r.taxAmount).toBeCloseTo(130, 2);
    expect(r.finalAmount).toBeCloseTo(9870, 2);
  });

  it("кейс 6: комиссия 0,3% и НКД", () => {
    const r = calculateBondV2(makeParams({
      buyPricePercent: 98,
      buyNkd: 25,
      sellNkd: 15,
      brokerCommissionPercent: 0.3,
      coupons: [coupon("2026-06-30", 80), coupon("2026-12-30", 80)],
    }));
    expect(r.totalInvested).toBeCloseTo(10080.15, 2);
    expect(r.profitBeforeTax).toBeCloseTo(1639.4, 2);
    expect(r.taxAmount).toBeCloseTo(213.12, 2);
    expect(r.finalAmount).toBeCloseTo(11506.43, 2);
  });

  it("кейс 7: дисконтная бумага без купонов", () => {
    const r = calculateBondV2(makeParams({
      buyPricePercent: 80,
      buyDate: "2026-01-01",
      sellDate: "2027-01-01",
      coupons: [],
    }));
    expect(r.couponCount).toBe(0);
    expect(r.profitBeforeTax).toBeCloseTo(2000, 2);
    expect(r.yearTaxes.map((y) => y.year)).toEqual([2027]);
    expect(r.taxAmount).toBeCloseTo(260, 2);
    expect(r.finalAmount).toBeCloseTo(9740, 2);
  });

  it("кейс 8: неполное расписание — флаг и без достройки", () => {
    const r = calculateBondV2(makeParams({
      buyDate: "2025-01-01",
      sellDate: "2027-01-24",
      coupons: [coupon("2025-06-01", 50), coupon("2025-10-01", 50)],
    }));
    expect(r.scheduleComplete).toBe(false);
    expect(r.couponCount).toBe(2);
    expect(r.profitBeforeTax).toBeCloseTo(1000, 2);
    expect(r.taxAmount).toBeCloseTo(130, 2);
    expect(r.finalAmount).toBeCloseTo(10870, 2);
  });

  it("кейс 9: границы дат — купон в день покупки и после продажи не входят", () => {
    const r = calculateBondV2(makeParams({
      buyDate: "2026-06-01",
      sellDate: "2026-12-01",
      coupons: [
        coupon("2026-06-01", 50),
        coupon("2026-09-01", 50),
        coupon("2026-12-01", 50),
        coupon("2027-03-01", 50),
      ],
    }));
    expect(r.couponCount).toBe(2);
    expect(r.totalCoupons).toBeCloseTo(1000, 2);
    expect(r.finalAmount).toBeCloseTo(10870, 2);
  });

  it("showDetails собирает купоны, продажу и НДФЛ по годам", () => {
    const r = calculateBondV2(makeParams({
      buyDate: "2026-01-01",
      sellDate: "2027-12-31",
      coupons: [coupon("2026-12-01", 80), coupon("2027-12-01", 80)],
      showDetails: true,
    }));
    const types = r.events.map((event) => event.type);
    expect(types.filter((type) => type === "coupon")).toHaveLength(2);
    expect(types.filter((type) => type === "tax")).toHaveLength(2);
    expect(types[types.length - 1]).toBe("tax");
    expect(r.events[r.events.length - 1]?.cumulativeCashflow).toBeCloseTo(r.netProfit, 2);
  });

  it("noTax обнуляет налог по всем годам", () => {
    const r = calculateBondV2(makeParams({
      coupons: [coupon("2026-06-30", 80), coupon("2026-12-30", 80)],
      noTax: true,
    }));
    expect(r.taxAmount).toBe(0);
    expect(r.yearTaxes.every((row) => row.taxAmount === 0)).toBe(true);
    expect(r.netProfit).toBeCloseTo(1600, 2);
  });

  it("невалидные даты не дают NaN и не включают купоны", () => {
    const r = calculateBondV2(makeParams({
      buyDate: "2026-02-30",
      sellDate: "2026-12-31",
      coupons: [coupon("2026-06-30", 80)],
    }));
    expect(r.holdingDays).toBe(0);
    expect(r.annualYieldPercent).toBe(0);
    expect(r.couponCount).toBe(0);
    expect(Number.isNaN(r.finalAmount)).toBe(false);
  });
});

describe("generateCouponSchedule", () => {
  it("генерирует полугодовые купоны до даты продажи", () => {
    const coupons = generateCouponSchedule(1000, 16, 2, "2026-01-01", "2027-01-01");
    expect(coupons.map((c) => c.date)).toEqual(["2026-07-01", "2027-01-01"]);
    expect(coupons[0]?.valueRub).toBeCloseTo(80, 2);
  });

  it("возвращает [] при нулевой ставке или обратных датах", () => {
    expect(generateCouponSchedule(1000, 0, 2, "2026-01-01", "2027-01-01")).toEqual([]);
    expect(generateCouponSchedule(1000, 16, 2, "2027-01-01", "2026-01-01")).toEqual([]);
  });
});
