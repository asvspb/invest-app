import { describe, expect, it } from "vitest";
import { calculateEMA, calculateOBV, calculateSMA, relativeStrength, rsChangePct, RS_SIX_MONTH_DAYS, sma, type Candle, type RsPoint } from "@shared/indicators";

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

describe("calculateSMA", () => {
  it("тот же расчёт, что sma: null в начальных точках", () => {
    const result = calculateSMA(series([1, 2, 3, 4]), 2);
    expect(result.map((p) => p.value)).toEqual([null, 1.5, 2.5, 3.5]);
  });
});

describe("calculateEMA — период 3 (k = 0.5)", () => {
  it("первые period−1 точек null, seed = SMA", () => {
    const result = calculateEMA(series([1, 2, 3, 4, 8]), 3);
    expect(result.slice(0, 2).every((p) => p.value === null)).toBe(true);
    expect(result[2]?.value).toBeCloseTo(2, 6);
  });

  it("дальше: 0.5·close + 0.5·prev", () => {
    const result = calculateEMA(series([1, 2, 3, 4, 8]), 3);
    expect(result[3]?.value).toBeCloseTo(3, 6);
    expect(result[4]?.value).toBeCloseTo(5.5, 6);
  });
});

function withVolume(closes: number[], volume: number, missing: number[] = []): Candle[] {
  return series(closes).map((c, i) => (missing.includes(i) ? c : { ...c, volume }));
}

describe("calculateOBV", () => {
  it("пустой массив — без объёма", () => {
    expect(calculateOBV([])).toEqual({ points: [], hasVolume: false });
  });

  it("нет объёмов вообще — без объёма", () => {
    expect(calculateOBV(series([1, 2, 3]).slice(0, 2)).hasVolume).toBe(false);
    expect(calculateOBV(withVolume([1, 2, 3], 10, [0, 1, 2])).hasVolume).toBe(false);
  });

  it("объём менее чем в 80 % баров — без объёма", () => {
    // 3 из 4 = 75 % < 80 %
    expect(calculateOBV(withVolume([1, 2, 3, 4], 10, [3])).hasVolume).toBe(false);
    // 4 из 5 = 80 % — порог достигнут
    expect(calculateOBV(withVolume([1, 2, 3, 4, 5], 10, [4])).hasVolume).toBe(true);
  });

  it("рост прибавляет объём, падение вычитает, равенство не меняет", () => {
    const { points, hasVolume } = calculateOBV(withVolume([10, 11, 12, 11, 11, 10], 100));
    expect(hasVolume).toBe(true);
    expect(points.map((p) => p.value)).toEqual([0, 100, 200, 100, 100, 0]);
    expect(points[1]?.date).toBe(series([1, 2])[1]?.date);
  });
});

describe("rsChangePct — изменение RS за календарное окно", () => {
  /** RS-точки по дням от 2026-01-01. */
  const rs = (values: number[], startDay = 1): RsPoint[] =>
    values.map((value, i) => ({
      date: new Date(Date.UTC(2026, 0, startDay + i)).toISOString().slice(0, 10),
      value,
    }));

  it("база — первая точка на границе окна или позже", () => {
    const values = Array.from({ length: RS_SIX_MONTH_DAYS + 30 }, () => 100);
    // Точка ровно на границе 183 дня и последняя — +2 %.
    values[RS_SIX_MONTH_DAYS] = 100;
    values[values.length - 1] = 102;
    expect(rsChangePct(rs(values))).toBeCloseTo(2);
  });

  it("окно считается в календарных днях — бары через один не ломают базу", () => {
    // Редкие бары (раз в 30 дней): база всё равно находится на границе.
    const dates: RsPoint[] = [];
    for (let day = 1; day <= 365; day += 30) {
      dates.push({ date: new Date(Date.UTC(2026, 0, day)).toISOString().slice(0, 10), value: 100 });
    }
    dates[dates.length - 1] = { date: dates.at(-1)!.date, value: 104 };
    expect(rsChangePct(dates)).toBeCloseTo(4);
  });

  it("отрицательное изменение и нестандартное окно", () => {
    const values = Array.from({ length: 12 }, () => 100);
    values[11] = 98;
    expect(rsChangePct(rs(values), 11)).toBeCloseTo(-2);
  });

  it("история короче окна → null", () => {
    expect(rsChangePct(rs([100, 101]))).toBeNull();
    expect(rsChangePct([])).toBeNull();
  });
});
