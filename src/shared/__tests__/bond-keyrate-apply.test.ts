import { afterEach, describe, expect, it, vi } from "vitest";
import type { BondCouponItem } from "../types";
import {
  computeAccruedNkdAtDate,
  estimateEarlySaleByCurve,
  generateFloaterCouponsByCurve,
} from "../bond-keyrate-apply";
import type { KeyRateCurve } from "../key-rate-curve";

/** Кривая A (ТЗ §Проверочные кейсы): линейное снижение 14 → 12 → 10 → 8 % . */
const CURVE_A: KeyRateCurve = {
  kind: "points",
  spotPercent: 14,
  points: [
    { months: 12, ratePercent: 12 },
    { months: 24, ratePercent: 10 },
    { months: 36, ratePercent: 8 },
  ],
};

const PD_COUPONS: BondCouponItem[] = [
  { date: "2027-12-19", valueRub: 100 },
  { date: "2028-12-19", valueRub: 100 },
  { date: "2029-12-19", valueRub: 100 },
  { date: "2030-12-19", valueRub: 100 },
];

function floaterParams(overrides?: Partial<Parameters<typeof generateFloaterCouponsByCurve>[0]>) {
  return {
    baseCoupons: [] as BondCouponItem[],
    buyDate: "2026-12-23",
    sellDate: "2027-12-22",
    faceValue: 1000,
    couponsPerYear: 4,
    couponPeriodDays: 91 as number | null,
    nextCouponDate: null as string | null,
    nextCouponValue: null as number | null,
    curve: CURVE_A,
    spreadPp: 0,
    ...overrides,
  };
}

describe("generateFloaterCouponsByCurve (T9)", () => {
  it("T9: флоатер 4 квартала по Кривой A — 4 убывающих купона, сумма 129.67 ₽", () => {
    const res = generateFloaterCouponsByCurve(floaterParams());
    expect(res.estimatedCount).toBe(4);
    expect(res.preservedFutureCount).toBe(0);
    expect(res.coupons.map((c) => c.valueRub)).toEqual([34.28, 33.04, 31.8, 30.55]);
    const sum = res.coupons.reduce((s, c) => s + c.valueRub, 0);
    expect(Math.round(sum * 100) / 100).toBe(129.67);
    expect(res.averageRatePercent).toBeCloseTo(13.0027, 2);
  });

  it("T9: на плоской кривой 14 % сумма купонов 139.60 ₽ (выше прогноза снижения КС)", () => {
    const res = generateFloaterCouponsByCurve(floaterParams({
      curve: { kind: "points", spotPercent: 14, points: [] },
    }));
    expect(res.estimatedCount).toBe(4);
    const sum = res.coupons.reduce((s, c) => s + c.valueRub, 0);
    expect(Math.round(sum * 100) / 100).toBe(139.6);
  });

  it("T9: фактический NEXTCOUPON сохраняется и не затирается расчётом", () => {
    const res = generateFloaterCouponsByCurve(floaterParams({
      nextCouponDate: "2027-03-24",
      nextCouponValue: 35,
    }));
    const fact = res.coupons.find((c) => c.date === "2027-03-24");
    expect(fact?.valueRub).toBe(35);
    expect(res.preservedFutureCount).toBe(1);
    expect(res.estimatedCount).toBe(3);
    expect(res.coupons).toHaveLength(4);
    expect(res.coupons.map((c) => c.valueRub)).toEqual([35, 33.04, 31.8, 30.55]);
  });

  it("покупка за 4 дня до выплаты: 1-й купон — полный 91-дневный период (34.90 ₽)", () => {
    const res = generateFloaterCouponsByCurve(floaterParams({
      buyDate: "2026-12-19",
      sellDate: "2027-09-22",
      nextCouponDate: "2026-12-23",
      nextCouponValue: null,
      curve: { kind: "points", spotPercent: 14, points: [] },
    }));
    expect(res.estimatedCount).toBe(4);
    expect(res.coupons.map((c) => c.valueRub)).toEqual([34.9, 34.9, 34.9, 34.9]);
  });

  it("спред п.п. сдвигает купонную ставку на всех расчётных купонах", () => {
    const res = generateFloaterCouponsByCurve(floaterParams({ spreadPp: 1 }));
    const sum = res.coupons.reduce((s, c) => s + c.valueRub, 0);
    expect(sum).toBeGreaterThan(129.67);
    expect(res.coupons[0]?.valueRub).toBeCloseTo(1000 * (14.7507 / 100) * (91 / 365), 1);
  });

  it("невалидные входы не падают: возвращаются только сохранённые купоны", () => {
    const res = generateFloaterCouponsByCurve(floaterParams({ sellDate: "2026-01-01", faceValue: 0 }));
    expect(res.estimatedCount).toBe(0);
    expect(res.coupons).toHaveLength(0);
  });
});

describe("estimateEarlySaleByCurve (T10)", () => {
  const params = {
    curve: CURVE_A,
    buyDate: "2026-12-19",
    matDate: "2030-12-19",
    faceValue: 1000,
    coupons: PD_COUPONS,
    exitSpreadPp: 1.0,
    couponPeriodDays: 365 as number | null,
  };

  // НАХОДКА (ТЗ §T10 vs формула ТЗ): 2026-12-19 → 2028-12-19 = 731 дн. (високосный
  // 2028), ACT/365 по формуле ТЗ даёт t = 2.00274 → r = 9.9945 % (не ровно 10 % из
  // таблицы ТЗ — она игнорирует 29.02.2028).dirty = 982.97 ₽ = 98.30 % (в ТЗ 982.87).
  it("T10: продажа 2028-12-19 (t=731/365, r=9.9945 %, YTM 10.9945 %): dirty 982.97 ₽, НКД 0", () => {
    const est = estimateEarlySaleByCurve({ ...params, sellDate: "2028-12-19" });
    expect(est).not.toBeNull();
    expect(est!.exitKeyRatePercent).toBeCloseTo(9.9945, 3);
    expect(est!.exitYtmPercent).toBeCloseTo(10.9945, 3);
    expect(est!.dirtyPriceRub).toBeCloseTo(982.97, 1);
    expect(est!.sellNkdRub).toBe(0);
    expect(est!.cleanPricePercent).toBeCloseTo(98.3, 1);
  });

  it("T10: продажа 2029-12-19 (t=3, r=8 %, YTM 9 %): dirty 1009.17 ₽ = 100.92 %", () => {
    const est = estimateEarlySaleByCurve({ ...params, sellDate: "2029-12-19" });
    expect(est).not.toBeNull();
    expect(est!.exitKeyRatePercent).toBeCloseTo(8, 9);
    expect(est!.exitYtmPercent).toBeCloseTo(9, 9);
    expect(est!.dirtyPriceRub).toBeCloseTo(1009.17, 1);
    expect(est!.cleanPricePercent).toBeCloseTo(100.92, 1);
  });

  // Точечная ставка на Кривой A в узле 24 мес. = 10 % (730 дн. = 2.0 г. ровно,
  // средняя за тот же период была бы 12 % — берётся узел, не усреднение).
  it("точечная ставка, не средняя: r(24 мес) = 10 % на кривой 14→12→10→8", () => {
    const est = estimateEarlySaleByCurve({ ...params, sellDate: "2028-12-18", exitSpreadPp: 0 });
    expect(est!.exitKeyRatePercent).toBe(10);
    expect(est!.exitYtmPercent).toBe(10);
  });

  it("НКД в середине купонного периода: год 2028 високосный → 50.00 ₽ на 2028-06-19", () => {
    const nkd = computeAccruedNkdAtDate(PD_COUPONS, "2028-06-19", null);
    expect(nkd).toBeCloseTo(50, 6);
  });

  it("roundKopecks: однократное округление — НКД 1,0046 ₽ → 1,00 ₽ (не 1,01)", () => {
    // period 100 дн., atDate ровно в середине: 2,0092 · 50/100 = 1,0046 ₽.
    const coupons: BondCouponItem[] = [{ date: "2027-04-10", valueRub: 2.0092 }];
    expect(computeAccruedNkdAtDate(coupons, "2027-02-19", 100)).toBe(1);
  });

  it("возвращает null при sell >= mat, sell <= buy и битых датах", () => {
    expect(estimateEarlySaleByCurve({ ...params, sellDate: "2030-12-19" })).toBeNull();
    expect(estimateEarlySaleByCurve({ ...params, sellDate: "2026-12-19" })).toBeNull();
    expect(estimateEarlySaleByCurve({ ...params, sellDate: "oops" })).toBeNull();
    expect(estimateEarlySaleByCurve({ ...params, sellDate: "2028-12-19", faceValue: 0 })).toBeNull();
  });
});

describe("синк key-rate-forecast-store → sandbox-store", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("холодный старт с invest.keyRateForecast.v1 (preset tight) подтягивает прогноз в Песочницу", async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value); },
      removeItem: (key: string) => { storage.delete(key); },
    });
    storage.set("invest.keyRateForecast.v1", JSON.stringify({
      preset: "tight",
      points: [
        { months: 12, ratePercent: 16 },
        { months: 24, ratePercent: 14 },
        { months: 36, ratePercent: 12 },
      ],
    }));
    vi.resetModules();
    const mod = await import("../../app/sandbox-store");
    const draft = mod.useSandboxStore().draft.value;
    expect(draft.keyRatePreset).toBe("tight");
    expect(draft.customKeyRatePoints).toEqual([
      { months: 12, ratePercent: 16 },
      { months: 24, ratePercent: 14 },
      { months: 36, ratePercent: 12 },
    ]);
  });
});
