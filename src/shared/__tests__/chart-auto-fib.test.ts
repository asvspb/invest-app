import { describe, expect, it } from "vitest";
import { FIB_RATIOS } from "../chart-geometry";
import { computeAutoFib, needsAutoFibLiveUpdate, type AutoFibCandle } from "../chart-auto-fib";

/** Ряд из `n` баров: база 150 + заданные оверрайды по индексам. */
function mkCandles(n: number, overrides: Record<number, { high: number; low: number }> = {}): AutoFibCandle[] {
  const out: AutoFibCandle[] = [];
  for (let i = 0; i < n; i += 1) {
    const o = overrides[i] ?? { high: 150, low: 148 };
    out.push({ date: `2026-01-${String(i + 1).padStart(2, "0")}`, high: o.high, low: o.low });
  }
  return out;
}

const BASE_FIB_RATIOS = FIB_RATIOS.filter((ratio) => ratio >= 0 && ratio <= 1);
const PRICES = (r: NonNullable<ReturnType<typeof computeAutoFib>>) => r.levels.map((l) => l.price);
const RATIOS = (r: NonNullable<ReturnType<typeof computeAutoFib>>) => r.levels.map((l) => l.ratio);

describe("chart-auto-fib: computeAutoFib", () => {
  it("G1: восходящий импульс (idxLow < idxHigh) — 7 уровней FIB_RATIOS (0..1), старт idxHigh − 5", () => {
    const result = computeAutoFib(mkCandles(15, { 2: { high: 101, low: 100 }, 10: { high: 200, low: 198 } }));
    expect(result).not.toBeNull();
    const r = result!;
    expect(r.direction).toBe("up");
    expect(r.highIndex).toBe(10);
    expect(r.lowIndex).toBe(2);
    expect(r.startIndex).toBe(5);
    expect(RATIOS(r)).toEqual(BASE_FIB_RATIOS);
    expect(PRICES(r)).toEqual([100, 119.1, 137.7, 150, 161, 180.9, 200]);
  });

  it("G2: нисходящий импульс (idxHigh < idxLow) — p1 = high, p2 = low, без расширений", () => {
    const result = computeAutoFib(mkCandles(15, { 7: { high: 300, low: 298 }, 12: { high: 102, low: 100 } }));
    expect(result).not.toBeNull();
    const r = result!;
    expect(r.direction).toBe("down");
    expect(r.highIndex).toBe(7);
    expect(r.lowIndex).toBe(12);
    expect(r.startIndex).toBe(2);
    expect(RATIOS(r)).toEqual(BASE_FIB_RATIOS);
    expect(PRICES(r)).toEqual([100, 138.2, 175.4, 200, 222, 261.8, 300]);
  });

  it("G3: кламп старта в начале истории (highIndex 0..5 → 0; 6 → 1)", () => {
    for (const hi of [0, 3, 5]) {
      const r = computeAutoFib(mkCandles(15, { [hi]: { high: 300, low: 100 } }))!;
      expect(r.startIndex).toBe(0);
    }
    const r6 = computeAutoFib(mkCandles(15, { 6: { high: 300, low: 100 } }))!;
    expect(r6.startIndex).toBe(1);
  });

  it("G4: пик на последнем баре — минимум 5 баров ширины", () => {
    const result = computeAutoFib(mkCandles(10, { 0: { high: 101, low: 100 }, 9: { high: 250, low: 248 } }));
    expect(result).not.toBeNull();
    const r = result!;
    expect(r.direction).toBe("up");
    expect(r.highIndex).toBe(9);
    expect(r.startIndex).toBe(4);
    expect(r.levels[3]?.price).toBe(175); // ratio 0.5
  });

  it("G5: равные экстремумы — первое вхождение (строгие > и <)", () => {
    const overrides: Record<number, { high: number; low: number }> = { 6: { high: 200, low: 198 }, 12: { high: 200, low: 198 } };
    const r = computeAutoFib(mkCandles(15, overrides))!;
    expect(r.highIndex).toBe(6);
    expect(r.startIndex).toBe(1);
  });

  it("G6a: пустой ряд и плоская свеча → null", () => {
    expect(computeAutoFib([])).toBeNull();
    expect(computeAutoFib([{ date: "2026-01-01", high: 150, low: 150 }])).toBeNull();
  });

  it("G6b: одна свеча с диапазоном → up, 7 уровней (0..1), старт 0", () => {
    const r = computeAutoFib([{ date: "2026-01-01", high: 200, low: 100 }])!;
    expect(r.direction).toBe("up");
    expect(r.startIndex).toBe(0);
    expect(r.levels).toHaveLength(BASE_FIB_RATIOS.length);
    expect(r.startDate).toBe("2026-01-01");
    expect(r.endDate).toBe("2026-01-01");
  });

  it("G6c: постоянный ряд → null", () => {
    const flat = Array.from({ length: 8 }, (_, i) => ({ date: `2026-01-${String(i + 1).padStart(2, "0")}`, high: 150, low: 150 }));
    expect(computeAutoFib(flat)).toBeNull();
  });

  it("G6d: NaN/Infinity пропускаются, high < low нормализуется", () => {
    const candles: AutoFibCandle[] = [
      { date: "2026-01-01", high: 120, low: 100 },
      { date: "2026-01-02", high: Number.NaN, low: 50 },
      { date: "2026-01-03", high: Number.POSITIVE_INFINITY, low: 40 },
      { date: "", high: 10, low: 1 },
      { date: "2026-01-05", high: 90, low: 200 }, // high < low → max/min
    ];
    const r = computeAutoFib(candles)!;
    expect(r.high).toBe(200);
    expect(r.low).toBe(90);
    expect(r.lowIndex).toBe(4);
    expect(r.highIndex).toBe(4);
    expect(r.direction).toBe("up");
  });

  it("G6e: offsetBars <= 0 или нечисловой → кламп к anchorIndex", () => {
    const candles = mkCandles(15, { 10: { high: 300, low: 100 } });
    expect(computeAutoFib(candles, 0)?.startIndex).toBe(10);
    expect(computeAutoFib(candles, Number.NaN)?.startIndex).toBe(10);
    expect(computeAutoFib(candles, -3)?.startIndex).toBe(10);
    expect(computeAutoFib(candles, 2.9)?.startIndex).toBe(8);
  });
});

describe("chart-auto-fib: needsAutoFibLiveUpdate", () => {
  const current = computeAutoFib([
    { date: "2026-01-01", high: 105, low: 100 },
    { date: "2026-01-02", high: 200, low: 102 },
  ])!;

  it("G7: тик внутри диапазона не пробивает ATH/ATL", () => {
    expect(needsAutoFibLiveUpdate(current, { date: "2026-01-03", high: 105, low: 195 })).toBe(false);
    expect(needsAutoFibLiveUpdate(current, { date: "2026-01-03", high: 200, low: 100 })).toBe(false);
  });

  it("G7: пробой ATH или ATL требует обновления", () => {
    expect(needsAutoFibLiveUpdate(current, { date: "2026-01-03", high: 190, low: 201 })).toBe(true);
    expect(needsAutoFibLiveUpdate(current, { date: "2026-01-03", high: 99, low: 110 })).toBe(true);
  });

  it("G7: NaN/Infinity и null-бар → false", () => {
    expect(needsAutoFibLiveUpdate(current, null)).toBe(false);
    expect(needsAutoFibLiveUpdate(current, { date: "", high: Number.NaN, low: 10 })).toBe(false);
    expect(needsAutoFibLiveUpdate(current, { date: "", high: 10, low: Number.POSITIVE_INFINITY })).toBe(false);
  });

  it("G7: current = null — сетка появится на первый неплоский тик", () => {
    expect(needsAutoFibLiveUpdate(null, { date: "", high: 101, low: 100 })).toBe(true);
    expect(needsAutoFibLiveUpdate(null, { date: "", high: 100, low: 100 })).toBe(false);
  });
});

describe("chart-auto-fib: G8 набор уровней", () => {
  it("G8: ratio — внутренний набор FIB_RATIOS (0..1, без 1.618 и 2.618), цены — линейная интерполяция", () => {
    const r = computeAutoFib(mkCandles(15, { 2: { high: 101, low: 100 }, 10: { high: 200, low: 198 } }))!;
    expect(RATIOS(r)).toEqual([0, 0.191, 0.377, 0.5, 0.61, 0.809, 1]);
    const high = r.high, low = r.low;
    for (const level of r.levels) {
      expect(level.price).toBeCloseTo(low + (high - low) * level.ratio, 8);
    }
  });
});
