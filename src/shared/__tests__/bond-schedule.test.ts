import { describe, expect, it } from "vitest";
import {
  BOND_COUPON_UI_TEXT, canGenerateCoupons, generateEstimatedCoupons,
} from "../bond-schedule";
import type { BondCouponItem } from "../types";

const BUY = "2026-12-16";
const SELL = "2027-09-22";

/** ОФЗ-ПК 29020: 23 прошлых купона (условно), 0 будущих, NEXTCOUPON 2026-12-23 без суммы, период 91 дн. */
function floater(over: Partial<Parameters<typeof canGenerateCoupons>[0]> = {}): Parameters<typeof canGenerateCoupons>[0] {
  const past: BondCouponItem[] = Array.from({ length: 23 }, (_, i) => ({
    date: `2026-0${(i % 9) + 1}-15`, valueRub: 35 + i,
  }));
  return {
    coupons: past,
    hasUnknownCoupons: true,
    nextCouponDate: "2026-12-23",
    nextCouponValue: null,
    ...over,
  };
}

/** ОФЗ-ПД: полный график до погашения (последний купон = дата продажи, фин. купон у ОФЗ-ПД совпадает с MATDATE). */
function fixedCouponBond(): Parameters<typeof canGenerateCoupons>[0] {
  return {
    coupons: [
      { date: "2027-01-20", valueRub: 62.13 },
      { date: "2027-07-20", valueRub: 62.13 },
      { date: "2027-09-22", valueRub: 62.13 },
    ],
    hasUnknownCoupons: false,
    nextCouponDate: "2027-01-20",
    nextCouponValue: 62.13,
  };
}

describe("bond-schedule TD-60: canGenerateCoupons", () => {
  it("ручной режим (null) → true", () => {
    expect(canGenerateCoupons(null, BUY, SELL)).toBe(true);
  });
  it("флоатер без будущих купонов → true", () => {
    expect(canGenerateCoupons(floater(), BUY, SELL)).toBe(true);
  });
  it("флоатер с фактом NEXTCOUPON и неполным графиком → true", () => {
    expect(canGenerateCoupons(floater({ nextCouponValue: 41.2 }), BUY, SELL)).toBe(true);
  });
  it("ОФЗ-ПД с полным графиком (последний купон за 3 дня до продажи) → false", () => {
    expect(canGenerateCoupons(fixedCouponBond(), BUY, SELL)).toBe(false);
  });
  it("ОФЗ-ПД при коротком сроке держания (до ближайшего купона) → false", () => {
    expect(canGenerateCoupons(fixedCouponBond(), BUY, "2027-01-25")).toBe(false);
  });
  it("битые даты → false", () => {
    expect(canGenerateCoupons(floater(), "битая", SELL)).toBe(false);
    expect(canGenerateCoupons(floater(), SELL, BUY)).toBe(false);
  });
});

describe("bond-schedule TD-60: generateEstimatedCoupons — RU000A102BV4", () => {
  const base = {
    buyDate: BUY,
    sellDate: SELL,
    faceValue: 1000,
    couponRate: 15.63,
    couponsPerYear: 4,
    couponPeriodDays: 91,
    nextCouponDate: "2026-12-23",
    nextCouponValue: null,
  };

  it("ровно 4 купона по шагу 91 дн. без 4-го в 2027-09-23 (календарная ловушка)", () => {
    const res = generateEstimatedCoupons({ ...base, baseCoupons: [] });
    expect(res.estimatedCount).toBe(4);
    expect(res.coupons.map((c) => c.date)).toEqual(["2026-12-23", "2027-03-24", "2027-06-23", "2027-09-22"]);
    for (const c of res.coupons) expect(c.valueRub).toBeCloseTo(39.08, 2);
  });

  it("факт NEXTCOUPON не затирается; перегенерация по 14 % без дублей", () => {
    const first = generateEstimatedCoupons({ ...base, baseCoupons: [], nextCouponValue: 41.2 });
    expect(first.coupons[0]).toEqual({ date: "2026-12-23", valueRub: 41.2 });
    expect(first.estimatedCount).toBe(3);
    // Перегенерация — от исходного графика ISS (неизменяемый loadedBond), не от first.coupons
    const second = generateEstimatedCoupons({ ...base, baseCoupons: [], couponRate: 14, nextCouponValue: 41.2 });
    expect(second.coupons.map((c) => c.date)).toEqual(first.coupons.map((c) => c.date));
    expect(second.coupons[0]?.valueRub).toBe(41.2);
    for (const c of second.coupons.slice(1)) expect(c.valueRub).toBeCloseTo(35, 2);
    expect(second.estimatedCount).toBe(3);
  });

  it("NEXTCOUPON уже в baseCoupons → без дублей; прошлые купоны сохранены", () => {
    const past: BondCouponItem[] = [{ date: "2026-09-24", valueRub: 30 }];
    const res = generateEstimatedCoupons({ ...base, baseCoupons: [{ date: "2026-12-23", valueRub: 41.2 }].concat(past), nextCouponValue: 41.2 });
    const dates = res.coupons.map((c) => c.date);
    expect(new Set(dates).size).toBe(dates.length);
    expect(res.coupons).toContainEqual({ date: "2026-09-24", valueRub: 30 });
    expect(res.coupons.filter((c) => c.date === "2026-12-23")).toHaveLength(1);
  });

  it("более 12 купонов не порождается при коротком периоде (потолок MAX_SCHEDULE_PAYMENTS)", () => {
    const res = generateEstimatedCoupons({
      ...base, buyDate: "2026-12-16", sellDate: "2026-12-20", baseCoupons: [], couponPeriodDays: 91,
    });
    expect(res.estimatedCount).toBe(0);
  });

  it("валидация: нулевой номинал/ставка → только preserved", () => {
    const res = generateEstimatedCoupons({ ...base, baseCoupons: [{ date: "2026-09-24", valueRub: 30 }], faceValue: 0 });
    expect(res.estimatedCount).toBe(0);
    expect(res.coupons).toHaveLength(1);
  });
});

describe("bond-schedule TD-60: тексты", () => {
  it("дисклеймер флоатера — точная формулировка брифа", () => {
    expect(BOND_COUPON_UI_TEXT.FLOATER_ESTIMATE_DISCLAIMER).toBe("флоатер: купон расчётный, определяется КС; фактический может отличаться");
  });
});
