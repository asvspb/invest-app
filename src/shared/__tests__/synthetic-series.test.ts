import { describe, expect, it } from "vitest";
import type { DailyCandle } from "../candles-aggregate";
import {
  computeSyntheticDailySeries,
  computeSyntheticStats,
  formatChartUnitValue,
  getSyntheticSpec,
  isSyntheticNegativeAllowed,
  isSyntheticTicker,
} from "../synthetic-series";

function candle(date: string, close: number): DailyCandle {
  return { date, open: close, high: close, low: close, close };
}

function makeRange(startIso: string, count: number, valueFn: (idx: number) => number): DailyCandle[] {
  const base = Date.parse(`${startIso}T00:00:00Z`);
  return Array.from({ length: count }, (_, idx) => {
    const date = new Date(base + idx * 86_400_000).toISOString().slice(0, 10);
    return candle(date, valueFn(idx));
  });
}

function mustSpec(ticker: string) {
  const spec = getSyntheticSpec(ticker);
  if (!spec) throw new Error(`missing spec ${ticker}`);
  return spec;
}

describe("synthetic-series core", () => {
  it("whitelist checks and negative flag", () => {
    expect(isSyntheticTicker("SYN:XAU_BRENT")).toBe(true);
    expect(isSyntheticTicker("SYN:UNKNOWN")).toBe(false);
    expect(isSyntheticNegativeAllowed("SYN:ZCYC_10Y2Y")).toBe(true);
    expect(isSyntheticNegativeAllowed("SYN:XAU_BRENT")).toBe(false);
  });

  it("K1: SYN:XAU_BRENT ratio and flat OHLC", () => {
    const spec = mustSpec("SYN:XAU_BRENT");
    const pts = computeSyntheticDailySeries(spec, {
      xauusd: [candle("2026-12-21", 2650)],
      "cb.f": [candle("2026-12-21", 74)],
    });
    expect(pts).toHaveLength(1);
    const p = pts[0]!;
    expect(p.close).toBeCloseTo(35.8108108, 5);
    expect(p.open).toBe(p.close);
    expect(p.high).toBe(p.close);
    expect(p.low).toBe(p.close);
    expect(formatChartUnitValue(p.close, spec.unit, spec.precision)).toBe("35.81");
  });

  it("K2: SYN:BRENT_RUB product", () => {
    const spec = mustSpec("SYN:BRENT_RUB");
    const pts = computeSyntheticDailySeries(spec, {
      "cb.f": [candle("2026-12-21", 74)],
      "USDRUB.CBR": [candle("2026-12-21", 100.5)],
    });
    expect(pts[0]?.close).toBeCloseTo(7437, 6);
  });

  it("K3: SYN:IMOEX_GOLD in grams of gold", () => {
    const spec = mustSpec("SYN:IMOEX_GOLD");
    const pts = computeSyntheticDailySeries(spec, {
      IMOEX: [candle("2026-12-21", 2800)],
      xauusd: [candle("2026-12-21", 2650)],
      "USDRUB.CBR": [candle("2026-12-21", 100)],
    });
    expect(pts[0]?.close).toBeCloseTo(0.328641, 5);
    expect(formatChartUnitValue(pts[0]!.close, spec.unit, spec.precision)).toBe("0.329 г");
  });

  it("K4: SYN:ZCYC_10Y2Y allows negative values and uses changeAbs", () => {
    const spec = mustSpec("SYN:ZCYC_10Y2Y");
    const pts = computeSyntheticDailySeries(spec, {
      RU10Y: [candle("2026-12-18", 15.2), candle("2026-12-21", 15.4)],
      RU02Y: [candle("2026-12-18", 18.75), candle("2026-12-21", 18.7)],
    });
    expect(pts[0]?.close).toBeCloseTo(-3.55, 6);
    expect(pts[1]?.close).toBeCloseTo(-3.3, 6);
    const stats = computeSyntheticStats(spec, pts);
    expect(stats.changeAbs).toBeCloseTo(0.25, 6);
    expect(stats.changePct).toBeNull();
    expect(formatChartUnitValue(pts[0]!.close, spec.unit, spec.precision)).toBe("−3.55 п.п.");
    expect(formatChartUnitValue(-0.001, "п.п.", 2)).toBe("0.00 п.п.");
  });

  it("K5: strict inner join drops unmatched holiday dates (market legs only)", () => {
    const spec = mustSpec("SYN:XAU_BRENT");
    const pts = computeSyntheticDailySeries(spec, {
      xauusd: [candle("2026-01-02", 70), candle("2026-01-05", 71), candle("2026-01-09", 72)],
      "cb.f": [candle("2026-01-09", 75)],
    });
    expect(pts.map((p) => p.date)).toEqual(["2026-01-09"]);
  });

  it("K6: drops zero, negative, and NaN denominators for ratio", () => {
    const spec = mustSpec("SYN:XAU_BRENT");
    const pts = computeSyntheticDailySeries(spec, {
      xauusd: [
        candle("2026-01-01", 2600),
        candle("2026-01-02", 2600),
        candle("2026-01-05", 2600),
        candle("2026-01-06", 2600),
      ],
      "cb.f": [
        candle("2026-01-01", 0),
        candle("2026-01-02", Number.NaN),
        candle("2026-01-05", -5),
        candle("2026-01-06", 80),
      ],
    });
    expect(pts).toHaveLength(1);
    expect(pts[0]?.date).toBe("2026-01-06");
    expect(pts[0]?.close).toBeCloseTo(32.5, 6);
  });

  it("K7 & K8: 5Y stats percentile, linear sample z-score (spread), and regime thresholds", () => {
    const spec = mustSpec("SYN:ZCYC_10Y2Y");
    const s60 = makeRange("2026-01-01", 60, (i) => i + 1);
    const st60 = computeSyntheticStats(spec, s60);
    expect(st60.percentile).toBe(99.2);
    expect(st60.zScore).toBe(1.69);
    expect(st60.regime).toBe("extreme_high");
    expect(st60.shortWindow).toBe(true);

    const s1 = [...makeRange("2026-01-01", 59, (i) => i + 2), candle("2026-03-01", 1)];
    expect(computeSyntheticStats(spec, s1).percentile).toBe(0.8);
    expect(computeSyntheticStats(spec, s1).zScore).toBe(-1.69);
    expect(computeSyntheticStats(spec, s1).regime).toBe("extreme_low");

    const s6 = [...makeRange("2026-01-01", 59, (i) => (i + 1 < 6 ? i + 1 : i + 2)), candle("2026-03-01", 6)];
    expect(computeSyntheticStats(spec, s6).percentile).toBe(9.2);
    expect(computeSyntheticStats(spec, s6).zScore).toBe(-1.4);
    expect(computeSyntheticStats(spec, s6).regime).toBe("extreme_low");

    const s30 = [...makeRange("2026-01-01", 59, (i) => (i + 1 < 30 ? i + 1 : i + 2)), candle("2026-03-01", 30)];
    expect(computeSyntheticStats(spec, s30).percentile).toBe(49.2);
    expect(computeSyntheticStats(spec, s30).zScore).toBe(-0.03);
    expect(computeSyntheticStats(spec, s30).regime).toBe("normal");
  });

  it("K7b: log z-score on multiplicative ratio — antisymmetry and scale invariance", () => {
    const spec = mustSpec("SYN:XAU_BRENT");
    const s60 = makeRange("2026-01-01", 60, (i) => i + 1);
    const sInv = s60.map((p) => ({ ...p, open: 1 / p.close, high: 1 / p.close, low: 1 / p.close, close: 1 / p.close }));
    const sScaled = s60.map((p) => ({ ...p, open: p.close * 10, high: p.close * 10, low: p.close * 10, close: p.close * 10 }));
    const z = computeSyntheticStats(spec, s60).zScore;
    const zInv = computeSyntheticStats(spec, sInv).zScore;
    const zScaled = computeSyntheticStats(spec, sScaled).zScore;
    expect(z).not.toBeNull();
    expect(zScaled).toBe(z);
    expect(zInv).toBeCloseTo(-z!, 2);
    // z(ln 60) для X=[1..60] — независимо вычислено: 1.0552 (см. находку в отчёте: в таблице ТЗ ~1.37).
    expect(z).toBeCloseTo(1.06, 1);
    expect(z).not.toBe(1.69);
  });

  it("K7c: log z vs linear z differ on the same series shape", () => {
    const ratio = mustSpec("SYN:XAU_BRENT");
    const spread = mustSpec("SYN:ZCYC_10Y2Y");
    const s60 = makeRange("2026-01-01", 60, (i) => i + 1);
    expect(computeSyntheticStats(ratio, s60).zScore).not.toBe(computeSyntheticStats(spread, s60).zScore);
  });

  it("K9: insufficient history (< 60 points)", () => {
    const spec = mustSpec("SYN:XAU_BRENT");
    const st = computeSyntheticStats(spec, makeRange("2026-01-01", 59, (i) => i + 1));
    expect(st.percentile).toBeNull();
    expect(st.zScore).toBeNull();
    expect(st.regime).toBe("insufficient");
    expect(st.shortWindow).toBe(true);
  });

  it("K10: constant series yields P50, zScore=null, normal regime", () => {
    const spec = mustSpec("SYN:XAU_BRENT");
    const st = computeSyntheticStats(spec, makeRange("2026-01-01", 60, () => 30));
    expect(st.percentile).toBe(50);
    expect(st.zScore).toBeNull();
    expect(st.regime).toBe("normal");
  });

  it("K11: 5Y window excludes old 2018 points", () => {
    const spec = mustSpec("SYN:XAU_BRENT");
    const old = makeRange("2018-01-01", 100, () => 1000);
    const recent = makeRange("2026-01-01", 60, (i) => i + 1);
    const st = computeSyntheticStats(spec, [...old, ...recent]);
    expect(st.sampleCount).toBe(60);
    expect(st.percentile).toBe(99.2);
  });

  it("F1: formatChartUnitValue keeps precision on empty unit", () => {
    expect(formatChartUnitValue(0.224, "", 3)).toBe("0.224");
    expect(formatChartUnitValue(1234.567, "", 3)).toBe("1 234.567");
    expect(formatChartUnitValue(-3.55, "", 2)).toBe("−3.55");
    expect(formatChartUnitValue(-0.0004, "", 2)).toBe("0.00");
    expect(formatChartUnitValue(0.328641, "г", 3)).toBe("0.329 г");
  });
});
