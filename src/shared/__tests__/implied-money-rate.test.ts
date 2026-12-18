import { describe, expect, it } from "vitest";
import {
  IMPLIED_TENORS,
  MAX_WEEK_LAG_DAYS,
  TERM_PREMIUM_PP,
  WEEK_LOOKBACK_DAYS,
  computeImpliedMoneyRates,
  computeImpliedMoneyRatesWithDelta,
  diffIsoDaysUtc,
  formatImpliedWeekDelta,
  impliedDeltaClass,
  pickWeekBasePoint,
} from "@shared/implied-money-rate";

describe("computeImpliedMoneyRates", () => {
  it("implied = YTM − премия за срок по каждому горизонту", () => {
    const rows = computeImpliedMoneyRates({ 1: 14.59, 2: 15.27, 3: 15.94, 5: 16.73, 10: 17.27 });
    expect(rows.map((r) => r.tenorYears)).toEqual([...IMPLIED_TENORS]);
    expect(rows[0]).toEqual({ tenorYears: 1, ytmPercent: 14.59, premiumPp: 0.2, impliedPercent: 14.39 });
    expect(rows[2]).toEqual({ tenorYears: 3, ytmPercent: 15.94, premiumPp: 0.75, impliedPercent: 15.19 });
    expect(rows[4]).toEqual({ tenorYears: 10, ytmPercent: 17.27, premiumPp: 1.0, impliedPercent: 16.27 });
  });

  it("нет данных по горизонту → ytmPercent и impliedPercent = null, премия остаётся", () => {
    const rows = computeImpliedMoneyRates({ 1: 14.59, 5: null });
    const byTenor = new Map(rows.map((r) => [r.tenorYears, r]));
    expect(byTenor.get(1)?.impliedPercent).toBe(14.39);
    expect(byTenor.get(5)?.ytmPercent).toBeNull();
    expect(byTenor.get(5)?.impliedPercent).toBeNull();
    expect(byTenor.get(5)?.premiumPp).toBe(TERM_PREMIUM_PP[5]);
    expect(byTenor.get(10)?.impliedPercent).toBeNull();
  });

  it("округление implied до 0,01 п.п.", () => {
    const rows = computeImpliedMoneyRates({ 3: 15.944 });
    expect(rows.find((r) => r.tenorYears === 3)?.impliedPercent).toBe(15.19);
  });

  it("премия — положительная константа для всех горизонтов", () => {
    for (const tenor of IMPLIED_TENORS) {
      expect(TERM_PREMIUM_PP[tenor]).toBeGreaterThan(0);
      expect(TERM_PREMIUM_PP[tenor]).toBeLessThan(1.5);
    }
  });
});

describe("pickWeekBasePoint: опорная точка «неделю назад»", () => {
  it("7 календарных дней и обычная неделя", () => {
    expect(WEEK_LOOKBACK_DAYS).toBe(7);
    expect(MAX_WEEK_LAG_DAYS).toBe(21);
    const points = [
      { date: "2026-12-10", ytm: 14.59 },
      { date: "2026-12-16", ytm: 14.35 },
      { date: "2026-12-17", ytm: 14.42 },
    ];
    expect(pickWeekBasePoint(points, "2026-12-17")).toEqual({ date: "2026-12-10", ytm: 14.59 });
    expect(pickWeekBasePoint(points, "2026-12-18")).toEqual({ date: "2026-12-10", ytm: 14.59 });
  });

  it("новогодние каникулы: откат на 2025-12-30 при лаге 10 дн. ≤ 21", () => {
    const points = [
      { date: "2025-12-30", ytm: 15.1 },
      { date: "2026-01-09", ytm: 15.2 },
    ];
    expect(pickWeekBasePoint(points, "2026-01-09")).toEqual({ date: "2025-12-30", ytm: 15.1 });
    expect(diffIsoDaysUtc("2026-01-09", "2025-12-30")).toBe(10);
  });

  it("устаревшая база > 21 дн. и недостаток истории → null", () => {
    const stale = [
      { date: "2026-11-20", ytm: 14.0 },
      { date: "2026-12-17", ytm: 14.42 },
    ];
    expect(pickWeekBasePoint(stale, "2026-12-17")).toBeNull();
    expect(pickWeekBasePoint([{ date: "2026-12-17", ytm: 14.42 }], "2026-12-17")).toBeNull();
    expect(pickWeekBasePoint([], "2026-12-17")).toBeNull();
  });

  it("NaN/битые даты фильтруются", () => {
    const points = [
      { date: "2026-12-09", ytm: Number.NaN },
      { date: "bad-date", ytm: 14.2 },
      { date: "2026-12-10", ytm: 14.59 },
      { date: "2026-12-17", ytm: 14.42 },
    ];
    expect(pickWeekBasePoint(points, "2026-12-17")).toEqual({ date: "2026-12-10", ytm: 14.59 });
    expect(pickWeekBasePoint(points, "не дата")).toBeNull();
  });
});

describe("computeImpliedMoneyRatesWithDelta: недельная динамика", () => {
  it("RU01Y: 17.12 14.42 vs 10.12 14.59 → −0.17 п.п. и −1.18 %", () => {
    const rows = computeImpliedMoneyRatesWithDelta(
      { 1: { date: "2026-12-17", ytm: 14.42 } },
      { 1: { date: "2026-12-10", ytm: 14.59 } },
    );
    const row = rows.find((r) => r.tenorYears === 1)!;
    expect(row.impliedPercent).toBe(14.22);
    expect(row.prevDate).toBe("2026-12-10");
    expect(row.prevImpliedPercent).toBe(14.39);
    expect(row.deltaWeekPp).toBe(-0.17);
    expect(row.deltaWeekPct).toBe(-1.18);
    expect(row.deltaWeekPp).toBe(Number((row.impliedPercent! - row.prevImpliedPercent!).toFixed(2)));
  });

  it("рост ставки: 14.00 → 14.35 → +0.35 п.п. и +2.5 %", () => {
    const rows = computeImpliedMoneyRatesWithDelta(
      { 1: { date: "2026-12-17", ytm: 14.55 } },
      { 1: { date: "2026-12-10", ytm: 14.2 } },
    );
    const row = rows.find((r) => r.tenorYears === 1)!;
    expect(row.deltaWeekPp).toBe(0.35);
    expect(row.deltaWeekPct).toBe(2.5);
    expect(formatImpliedWeekDelta(0.35, "pp")).toBe("+0.35 п.п.");
    expect(formatImpliedWeekDelta(2.5, "pct")).toBe("+2.50 %");
    expect(impliedDeltaClass(0.35)).toBe("num-pos");
  });

  it("нет прежней точки → дельты null, формат «—»", () => {
    const rows = computeImpliedMoneyRatesWithDelta({ 1: { date: "2026-12-17", ytm: 14.42 } }, {});
    const row = rows.find((r) => r.tenorYears === 1)!;
    expect(row.prevDate).toBeNull();
    expect(row.prevImpliedPercent).toBeNull();
    expect(row.deltaWeekPp).toBeNull();
    expect(row.deltaWeekPct).toBeNull();
    expect(formatImpliedWeekDelta(null, "pct")).toBe("—");
    expect(impliedDeltaClass(null)).toBe("");
  });

  it("нулевая/околонулевая дельта → 0 без −0.00 и без класса", () => {
    const rows = computeImpliedMoneyRatesWithDelta(
      { 1: { date: "2026-12-17", ytm: 14.42 } },
      { 1: { date: "2026-12-10", ytm: 14.42 } },
    );
    const row = rows.find((r) => r.tenorYears === 1)!;
    expect(Object.is(row.deltaWeekPp, -0)).toBe(false);
    expect(Object.is(row.deltaWeekPct, -0)).toBe(false);
    expect(formatImpliedWeekDelta(-0.001, "pct")).toBe("0.00 %");
    expect(formatImpliedWeekDelta(-0.001, "pp")).toBe("0.00 п.п.");
    expect(impliedDeltaClass(-0.001)).toBe("");
  });

  it("падение форматируется одним типографским минусом", () => {
    expect(formatImpliedWeekDelta(-0.17, "pp")).toBe("−0.17 п.п.");
    expect(formatImpliedWeekDelta(-1.18, "pct")).toBe("−1.18 %");
    expect(impliedDeltaClass(-1.18)).toBe("num-neg");
  });

  it("prevImpliedPercent ≤ 0 → deltaWeekPct null, deltaWeekPp считается", () => {
    const rows = computeImpliedMoneyRatesWithDelta(
      { 1: { date: "2026-12-17", ytm: 14.42 } },
      { 1: { date: "2026-12-10", ytm: 0.1 } },
    );
    const row = rows.find((r) => r.tenorYears === 1)!;
    expect(row.prevImpliedPercent).toBe(-0.1);
    expect(row.deltaWeekPp).toBe(14.32);
    expect(row.deltaWeekPct).toBeNull();
  });
});
