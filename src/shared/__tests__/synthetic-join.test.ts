import { describe, expect, it } from "vitest";
import type { DailyCandle } from "../candles-aggregate";
import { isUtcWeekday } from "../synthetic-join";
import { computeSyntheticDailySeries, getSyntheticSpec } from "../synthetic-series";

function candle(date: string, close: number): DailyCandle {
  return { date, open: close, high: close, low: close, close };
}

function mustSpec(ticker: string) {
  const spec = getSyntheticSpec(ticker);
  if (!spec) throw new Error(`missing spec ${ticker}`);
  return spec;
}

describe("isUtcWeekday", () => {
  it("keeps Mon-Fri, rejects Sat/Sun and invalid dates", () => {
    expect(isUtcWeekday("2026-12-14")).toBe(true); // Пн
    expect(isUtcWeekday("2026-12-18")).toBe(true); // Пт
    expect(isUtcWeekday("2026-12-12")).toBe(false); // Сб
    expect(isUtcWeekday("2026-12-13")).toBe(false); // Вс
    expect(isUtcWeekday("not-a-date")).toBe(false);
  });
});

describe("alignSyntheticLegs via computeSyntheticDailySeries", () => {
  it("J1: Saturday CBR rate serves Monday (as-of, no weekend drop in CBR leg)", () => {
    const spec = mustSpec("SYN:BRENT_RUB");
    const pts = computeSyntheticDailySeries(spec, {
      "cb.f": [candle("2026-12-11", 75), candle("2026-12-14", 76)],
      "USDRUB.CBR": [candle("2026-12-11", 99), candle("2026-12-12", 100)],
    });
    expect(pts.map((p) => p.date)).toEqual(["2026-12-11", "2026-12-14"]);
    expect(pts[0]?.close).toBeCloseTo(7425, 6);
    expect(pts[1]?.close).toBeCloseTo(7600, 6); // субботний 100, а не пятничный 99
  });

  it("J2: Sunday TradingView bars are dropped on the trading axis", () => {
    const spec = mustSpec("SYN:XAU_BRENT");
    const pts = computeSyntheticDailySeries(spec, {
      xauusd: [candle("2026-12-13", 2650), candle("2026-12-14", 2650)],
      "cb.f": [candle("2026-12-13", 75), candle("2026-12-14", 75)],
    });
    expect(pts.map((p) => p.date)).toEqual(["2026-12-14"]);
  });

  it("J3: as-of lag limit 14 days inclusive", () => {
    const spec = mustSpec("SYN:BRENT_RUB");
    const pts = computeSyntheticDailySeries(spec, {
      "cb.f": [
        candle("2026-01-09", 72),
        candle("2026-01-14", 73),
        candle("2026-01-15", 74),
      ],
      "USDRUB.CBR": [candle("2025-12-31", 100)],
    });
    expect(pts.map((p) => p.date)).toEqual(["2026-01-09", "2026-01-14"]);
    expect(pts[0]?.close).toBeCloseTo(7200, 6);
    expect(pts[1]?.close).toBeCloseTo(7300, 6);
  });

  it("J4: no look-ahead before the first as-of row", () => {
    const spec = mustSpec("SYN:BRENT_RUB");
    const pts = computeSyntheticDailySeries(spec, {
      "cb.f": [candle("2026-01-05", 72)],
      "USDRUB.CBR": [candle("2026-01-06", 100)],
    });
    expect(pts).toEqual([]);
  });

  it("J5: strict exact join kept for market legs (SYN:XAU_BRENT)", () => {
    const spec = mustSpec("SYN:XAU_BRENT");
    const pts = computeSyntheticDailySeries(spec, {
      xauusd: [candle("2026-01-02", 70), candle("2026-01-09", 71)],
      "cb.f": [candle("2026-01-09", 75)],
    });
    expect(pts.map((p) => p.date)).toEqual(["2026-01-09"]);
    expect(pts[0]?.close).toBeCloseTo(71 / 75, 6);
  });

  it("J6: as-of on SYN:IMOEX_GOLD third leg, exact on market legs", () => {
    const spec = mustSpec("SYN:IMOEX_GOLD");
    const pts = computeSyntheticDailySeries(spec, {
      IMOEX: [candle("2026-12-14", 2800)],
      xauusd: [candle("2026-12-14", 2650)],
      "USDRUB.CBR": [candle("2026-12-12", 100)],
    });
    expect(pts.map((p) => p.date)).toEqual(["2026-12-14"]);
    expect(pts[0]?.close).toBeCloseTo((2800 * 31.1034768) / (2650 * 100), 5);
  });

  it("J7: missing leg yields empty series", () => {
    const spec = mustSpec("SYN:BRENT_RUB");
    const pts = computeSyntheticDailySeries(spec, { "cb.f": [candle("2026-12-14", 76)] });
    expect(pts).toEqual([]);
  });
});
