import { describe, expect, it } from "vitest";
import type { Candle, IndicatorPoint } from "../indicators";
import {
  getRvwapWindowForTf, rollingVwapPro, RVWAP_BAND2_MULT, RVWAP_SIGMA_FLOOR_MULT,
} from "../chart-rvwap";

function dateOf(i: number): string {
  return new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
}

function flat(i: number, price: number, volume = 100): Candle {
  return { date: dateOf(i), open: price, high: price, low: price, close: price, volume };
}

function ranged(i: number, close: number, high: number, low: number, volume = 100): Candle {
  return { date: dateOf(i), open: close, high, low, close, volume };
}

describe("chart-rvwap: warm-up и точность", () => {
  it("жёсткий warm-up гейт: null до windowBars - 1, первый валидный на 62 при окне 63", () => {
    const candles = Array.from({ length: 80 }, (_, i) => flat(i, 100));
    const points = rollingVwapPro(candles, { windowBars: 63 });
    for (let i = 0; i < 62; i += 1) {
      expect(points[i]!.value).toBeNull();
      expect(points[i]!.upper1).toBeNull();
      expect(points[i]!.zScore).toBeNull();
      expect(points[i]!.pullback).toBeNull();
      expect(points[i]!.mode).toBe("twap");
    }
    expect(points[62]!.value).not.toBeNull();
    expect(points[62]!.value).toBeCloseTo(100, 9);
  });

  it("точность RVWAP и 2-проходной дисперсии (низкая база)", () => {
    const candles = [flat(0, 100, 10), flat(1, 110, 30), flat(2, 120, 10)];
    const last = rollingVwapPro(candles, { windowBars: 3, capMult: 100 })[2]!;
    expect(last.value).toBeCloseTo(110.0, 9);
    expect(last.smaEq).toBeCloseTo(110.0, 9);
    expect(last.sdRaw).toBeCloseTo(Math.sqrt(40), 6);
  });

  it("нет catastrophic cancellation на высокой базе цены", () => {
    const candles = [flat(0, 100_000, 10), flat(1, 100_010, 30), flat(2, 100_020, 10)];
    const last = rollingVwapPro(candles, { windowBars: 3, capMult: 100 })[2]!;
    expect(last.sdRaw).toBeCloseTo(Math.sqrt(40), 6);
    expect(last.value).toBeCloseTo(100_010, 6);
  });
});

describe("chart-rvwap: Lag-1 Spike Cap ×3", () => {
  it("21-й бар со спайком ×100 подрезается до 300 и не перекашивает линию", () => {
    const candles = Array.from({ length: 20 }, (_, i) => flat(i, 100, 100));
    candles.push(flat(20, 200, 10_000));
    const last = rollingVwapPro(candles, { windowBars: 21 })[20]!;
    expect(last.isCapped).toBe(true);
    expect(last.cappedInWindow).toBe(1);
    expect(last.value).toBeCloseTo((20 * 100 * 100 + 300 * 200) / 2300, 3);
  });
});

describe("chart-rvwap: TWAP-фолбэк", () => {
  it("при нулевом объёме — mode twap, value === smaEq, перекоса нет", () => {
    const candles = Array.from({ length: 10 }, (_, i) => flat(i, 100 + i, 0));
    const last = rollingVwapPro(candles, { windowBars: 10 })[9]!;
    expect(last.mode).toBe("twap");
    expect(last.value).toBeCloseTo(last.smaEq!, 9);
    expect(last.volSkewSig).toBeNull();
    expect(last.volSkewTone).toBeNull();
  });

  it("1 бар из 10 с объёмом (10% < 50%) — остаётся twap, линия не залипает", () => {
    const candles = Array.from({ length: 10 }, (_, i) => flat(i, 100 + i, i === 9 ? 500 : 0));
    const last = rollingVwapPro(candles, { windowBars: 10 })[9]!;
    expect(last.mode).toBe("twap");
    expect(last.value).toBeCloseTo(104.5, 9);
  });
});

describe("chart-rvwap: объёмный перекос (RVWAP vs SMA)", () => {
  it("объём накоплен внизу растущего ряда → value < smaEq, accum_low", () => {
    const candles = Array.from({ length: 20 }, (_, i) => flat(i, 100 + i, i < 10 ? 200 : 50));
    const last = rollingVwapPro(candles, { windowBars: 20 })[19]!;
    expect(last.mode).toBe("rvwap");
    expect(last.value!).toBeLessThan(last.smaEq!);
    expect(last.volSkewSig!).toBeLessThan(-0.15);
    expect(last.volSkewTone).toBe("accum_low");
  });

  it("объём накоплен наверху → overhead_high", () => {
    const candles = Array.from({ length: 20 }, (_, i) => flat(i, 100 + i, i < 10 ? 50 : 200));
    const last = rollingVwapPro(candles, { windowBars: 20 })[19]!;
    expect(last.value!).toBeGreaterThan(last.smaEq!);
    expect(last.volSkewSig!).toBeGreaterThan(0.15);
    expect(last.volSkewTone).toBe("overhead_high");
  });
});

describe("chart-rvwap: Sigma Floor = 0.25 × effAtr", () => {
  it("плоский участок после волатильного: sdRaw = 0, но sdEff = 0.25 × effAtr > 0", () => {
    const candles: Candle[] = [];
    for (let i = 0; i < 30; i += 1) candles.push(ranged(i, 100, 105, 95, 100));
    for (let i = 30; i < 40; i += 1) candles.push(flat(i, 100, 100));
    const points = rollingVwapPro(candles, { windowBars: 10 });
    const last = points[39]!;
    expect(last.sdRaw).toBeCloseTo(0, 9);
    expect(last.sdEff!).toBeGreaterThan(0);
    expect(last.sdEff!).toBeGreaterThanOrEqual(RVWAP_SIGMA_FLOOR_MULT * 4 - 1e-9);
    expect(Number.isFinite(last.zScore!)).toBe(true);
    expect(last.zone).toBe("at_vwap");
  });
});

describe("chart-rvwap: адаптация окна по ТФ", () => {
  it("getRvwapWindowForTf: D=63, W=13, M=3", () => {
    expect(getRvwapWindowForTf(63, "D")).toBe(63);
    expect(getRvwapWindowForTf(63, "W")).toBe(13);
    expect(getRvwapWindowForTf(63, "M")).toBe(3);
  });

  it("минимальные окна: W ≥ 5, M ≥ 3, Y ≥ 2 для всех пресетов", () => {
    for (const preset of [21, 63, 126, 252] as const) {
      expect(getRvwapWindowForTf(preset, "W")).toBeGreaterThanOrEqual(5);
      expect(getRvwapWindowForTf(preset, "M")).toBeGreaterThanOrEqual(3);
      expect(getRvwapWindowForTf(preset, "Y")).toBeGreaterThanOrEqual(2);
    }
  });
});

function syntheticSma(candles: Candle[], fromIndex: number, value: number | null): IndicatorPoint[] {
  return candles.map((c, i) => ({ date: c.date, value: i < fromIndex ? null : value }));
}

function pullbackCandles(): Candle[] {
  const candles: Candle[] = [];
  for (let i = 0; i < 210; i += 1) candles.push(flat(i, 100));
  for (let i = 210; i < 215; i += 1) candles.push(flat(i, 100 + (i - 209)));
  candles.push(ranged(215, 106, 106, 100));
  return candles;
}

function pullbackShortCandles(): Candle[] {
  const candles: Candle[] = [];
  for (let i = 0; i < 210; i += 1) candles.push(flat(i, 100));
  for (let i = 210; i < 215; i += 1) candles.push(flat(i, 100 - (i - 209)));
  candles.push(ranged(215, 94, 98, 94));
  return candles;
}

describe("chart-rvwap: диагностический pullback и hasSma-гейт", () => {
  it("long: 3 бара строго выше value+tol, затем касание и закрытие > value", () => {
    const candles = pullbackCandles();
    const points = rollingVwapPro(candles, { windowBars: 5, sma200Series: syntheticSma(candles, 200, 50) });
    const last = points[215]!;
    expect(last.slopeDir).toBe(1);
    expect(last.pullback).toBe("long");
  });

  it("short: зеркальный сценарий ниже sma200", () => {
    const candles = pullbackShortCandles();
    const points = rollingVwapPro(candles, { windowBars: 5, sma200Series: syntheticSma(candles, 200, 1000) });
    const last = points[215]!;
    expect(last.slopeDir).toBe(-1);
    expect(last.pullback).toBe("short");
  });

  it("до прогрева SMA 200 (hasSma = false) pullback запрещён в обе стороны", () => {
    const candles = pullbackCandles();
    const longPoints = rollingVwapPro(candles, { windowBars: 5, sma200Series: syntheticSma(candles, 999, 50) });
    expect(longPoints[215]!.pullback).toBeNull();
    const shortCandles = pullbackShortCandles();
    const shortPoints = rollingVwapPro(shortCandles, { windowBars: 5, sma200Series: syntheticSma(shortCandles, 999, 1000) });
    expect(shortPoints[215]!.pullback).toBeNull();
  });

  it("без sma200Series pullback всегда null", () => {
    const candles = pullbackCandles();
    expect(rollingVwapPro(candles, { windowBars: 5 })[215]!.pullback).toBeNull();
  });
});

describe("chart-rvwap: граничные случаи", () => {
  it("пустой массив → []", () => {
    expect(rollingVwapPro([])).toEqual([]);
  });

  it("один бар → один тёплый null-пункт", () => {
    const points = rollingVwapPro([flat(0, 100, 100)]);
    expect(points).toHaveLength(1);
    expect(points[0]!.value).toBeNull();
  });

  it("полосы считаются от value через sdEff", () => {
    const candles = Array.from({ length: 5 }, (_, i) => flat(i, 100 + i, 100));
    const last = rollingVwapPro(candles, { windowBars: 5 })[4]!;
    expect(last.upper2).toBeCloseTo(last.value! + RVWAP_BAND2_MULT * last.sdEff!, 9);
    expect(last.lower2).toBeCloseTo(last.value! - RVWAP_BAND2_MULT * last.sdEff!, 9);
  });
});
