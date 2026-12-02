import { describe, expect, it } from "vitest";
import { relativeStrength, sma, type Candle } from "@shared/indicators";

function series(values: number[], startDay = 1): Candle[] {
  return values.map((close, i) => ({
    date: new Date(Date.UTC(2026, 0, startDay + i)).toISOString().slice(0, 10),
    open: close,
    high: close,
    low: close,
    close,
  }));
}

const flat = (n: number): Candle[] => series(Array.from({ length: n }, () => 100));

describe("sma — окно 200", () => {
  it("199 свечей — все null", () => {
    const result = sma(flat(199), 200);
    expect(result.every((p) => p.value === null)).toBe(true);
    expect(result).toHaveLength(199);
  });

  it("200 свечей — одно среднее в конце", () => {
    const candles = series(Array.from({ length: 200 }, (_, i) => (i === 199 ? 300 : 100)));
    const result = sma(candles, 200);
    expect(result[198]?.value).toBeNull();
    expect(result[199]?.value).toBeCloseTo((199 * 100 + 300) / 200, 6);
  });

  it("201 свеча — окно сдвигается", () => {
    const candles = series([...Array.from({ length: 199 }, () => 100), 300, 500]);
    const result = sma(candles, 200);
    expect(result[199]?.value).toBeCloseTo((199 * 100 + 300) / 200, 6);
    expect(result[200]?.value).toBeCloseTo((198 * 100 + 300 + 500) / 200, 6);
  });
});

describe("relativeStrength", () => {
  it("в начале 100, затем A +10% → 110", () => {
    const rs = relativeStrength(series([100, 110]), series([100, 100]));
    expect(rs[0]?.value).toBeCloseTo(100, 6);
    expect(rs[1]?.value).toBeCloseTo(110, 6);
  });

  it("обратный случай: A −10% → 90", () => {
    const rs = relativeStrength(series([100, 90]), series([100, 100]));
    expect(rs[1]?.value).toBeCloseTo(90, 6);
  });

  it("несовпадающие даты не ломают расчёт", () => {
    const a = series([100, 110, 120]);
    const b = series([100, 100], 2); // даты 02.01, 03.01
    const rs = relativeStrength(a, b);
    expect(rs.map((p) => p.date)).toEqual(a.slice(1).map((p) => p.date));
    expect(rs[0]?.value).toBeCloseTo(100, 6);
  });
});
