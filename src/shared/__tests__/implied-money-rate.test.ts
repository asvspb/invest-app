import { describe, expect, it } from "vitest";
import {
  IMPLIED_TENORS,
  TERM_PREMIUM_PP,
  computeImpliedMoneyRates,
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
