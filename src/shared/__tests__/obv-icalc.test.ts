import { describe, expect, it } from "vitest";
import {
  barWeight,
  calculateObvICalc,
  cleanVolumes,
  findDivergences,
  OBV_ICALC_DEFAULTS,
  type ObvICalcParams,
} from "../obv-icalc";
import type { Candle } from "../indicators";

const CLASSIC: ObvICalcParams = {
  ...OBV_ICALC_DEFAULTS, volCap: false, weight: "classic", mode: "cumulative", ma: "none", maLen: 2, bbMult: 2,
};

function candles(rows: Array<[number, number, number, number, number]>): Candle[] {
  return rows.map(([open, high, low, close, volume], i) => ({
    date: `2026-01-${String(i + 1).padStart(2, "0")}`, open, high, low, close, volume,
  }));
}

describe("cleanVolumes — lag-1 фильтр спайков", () => {
  it("спайк срезается до базы × множитель и не раздувает свою базу", () => {
    const base = candles(Array.from({ length: 10 }, () => [10, 11, 9, 10, 100] as [number, number, number, number, number]));
    const { capped } = cleanVolumes(base, OBV_ICALC_DEFAULTS);
    // Первые бары: база 0 (expandAvg) → не режем; с 21-го (нет) — на этом ряде база нулевая.
    expect(capped.every((c) => !c)).toBe(true);
    // Серия с заполненной историей: спайк режется к медиане × 3.
    const hist = candles(Array.from({ length: 25 }, () => [10, 11, 9, 10, 100] as [number, number, number, number, number]));
    hist[24]!.volume = 1000;
    const cappedResult = cleanVolumes(hist, OBV_ICALC_DEFAULTS);
    expect(cappedResult.capped[24]).toBe(true);
    expect(cappedResult.clean[24]).toBe(300);
  });

  it("чистые объёмы проходят без изменений", () => {
    const data = candles([[10, 11, 9, 10, 500]]);
    const { clean, capped } = cleanVolumes(data, OBV_ICALC_DEFAULTS);
    expect(clean).toEqual([500]);
    expect(capped).toEqual([false]);
  });
});

describe("barWeight — взвешивание свечи", () => {
  const up = { date: "d", open: 10, high: 12, low: 8, close: 12, volume: 1 };
  const upTopWick = { date: "d", open: 10, high: 20, low: 9.9, close: 12, volume: 1 };
  it("classic: рост +1", () => expect(barWeight(up, 10, "classic")).toBe(1));
  it("hybrid: длинная верхняя тень гасит вес (CLV < 0 тянет ниже классики)", () => {
    expect(barWeight(upTopWick, 10, "hybrid")).toBeLessThan(0.5);
  });
  it("body: вес = тело / диапазон", () => expect(barWeight(up, 9, "body")).toBeCloseTo(0.5));
  it("clv: закрытие на хае = +1", () => expect(barWeight(up, 10, "clv")).toBe(1));
});

describe("calculateObvICalc — режимы накопления", () => {
  const rows: Array<[number, number, number, number, number]> = [
    [10, 11, 9, 11, 100], [11, 12, 10, 12, 200], [12, 13, 11, 11, 300],
    [11, 12, 10, 12, 400], [12, 13, 11, 13, 500],
  ];
  it("classic + cumulative = классический OBV (первый бар — 0, референс)", () => {
    const result = calculateObvICalc(candles(rows), CLASSIC);
    expect(result.hasVolume).toBe(true);
    expect(result.points.map((p) => p.value)).toEqual([0, 200, -100, 300, 800]);
  });
  it("rolling — сумма шагов за окно", () => {
    const result = calculateObvICalc(candles(rows), { ...CLASSIC, mode: "rolling", window: 2 });
    expect(result.points.map((p) => p.value)).toEqual([0, 200, -100, 100, 900]);
  });
  it("normalized — стационарный осциллятор", () => {
    const result = calculateObvICalc(candles(rows), { ...CLASSIC, mode: "normalized", window: 5 });
    for (const point of result.points) expect(Math.abs(point.value)).toBeLessThanOrEqual(100);
    // Все бары растущие → +100.
    const up = candles(Array.from({ length: 10 }, (_, i) => [10 + i, 11 + i, 9 + i, 11 + i, 100] as [number, number, number, number, number]));
    const last = calculateObvICalc(up, { ...CLASSIC, mode: "normalized", window: 5 }).points.at(-1)!;
    expect(last.value).toBeGreaterThan(95);
  });
  it("нет объёмов — hasVolume false", () => {
    const data = candles(rows).map((c) => ({ ...c, volume: 0 }));
    expect(calculateObvICalc(data, CLASSIC).hasVolume).toBe(false);
  });
});

describe("calculateObvICalc — MA, BB, Z-score и режим", () => {
  it("MA/BB null при ma: none", () => {
    const points = calculateObvICalc(candles([[10, 11, 9, 11, 100]]), CLASSIC).points;
    expect(points[0]!.ma).toBeNull();
    expect(points[0]!.bbUpper).toBeNull();
    expect(points[0]!.regime).toBe("neutral");
  });
  it("EMA-MA считается, Z-score конечен", () => {
    const rows = Array.from({ length: 40 }, (_, i) => [10, 11, 9, 10 + (i % 3), 100] as [number, number, number, number, number]);
    const points = calculateObvICalc(candles(rows), { ...OBV_ICALC_DEFAULTS, volCap: false, weight: "classic" }).points;
    const last = points.at(-1)!;
    expect(last.ma).not.toBeNull();
    expect(Number.isFinite(last.zScore)).toBe(true);
    expect(["up", "down", "breakout-up", "breakout-down"]).toContain(last.regime);
  });
  it("спайки в окне базы считаются", () => {
    const rows = Array.from({ length: 25 }, () => [10, 11, 9, 11, 100] as [number, number, number, number, number]);
    const data = candles(rows);
    data[24]!.volume = 10_000;
    const result = calculateObvICalc(data, OBV_ICALC_DEFAULTS);
    expect(result.spikes).toBe(1);
  });
  it("invertSignals меняет метки bull↔bear, не трогая даты", () => {
    // Классическая бычья дивергенция: цена делает более низкий лоу (глубокая тень),
    // OBV — более высокое дно. 20 баров, объём 100 у каждого.
    const closes = [36, 34, 32, 30, 28, 26, 24, 22, 28, 34, 42, 46, 52, 48, 44, 40, 46, 52, 58, 64];
    const data = candles(closes.map((c, i) => {
      const low = i === 15 ? 10 : i === 7 ? 20 : c - 1;
      return [c - 1, c + 1, low, c, 100] as [number, number, number, number, number];
    }));
    const classic: ObvICalcParams = { ...OBV_ICALC_DEFAULTS, volCap: false, weight: "classic", ma: "none", maLen: 2 };
    const base = calculateObvICalc(data, classic).divergences;
    expect(base).toContainEqual({ date: data[15]!.date, kind: "bull" });
    const flipped = calculateObvICalc(data, { ...classic, invertSignals: true }).divergences;
    expect(flipped.map((d) => d.date)).toEqual(base.map((d) => d.date));
    expect(flipped).toContainEqual({ date: data[15]!.date, kind: "bear" });
  });
});

describe("findDivergences — пивоты и подтверждение", () => {
  it("бычья дивергенция: цена ниже, OBV выше (два подтверждённых пивота)", () => {
    const n = 20;
    const obv: number[] = [];
    const lows: number[] = [];
    const highs: number[] = [];
    for (let i = 0; i < n; i += 1) {
      const d1 = Math.abs(i - 6);
      const d2 = Math.abs(i - 13);
      obv.push(i <= 6 ? 18 + d1 * 2 : i <= 13 ? 20 + d2 * 2 : 30);
      lows.push(i === 6 ? 100 : i === 13 ? 90 : 105);
      highs.push(115);
    }
    const found = findDivergences(obv, lows, highs);
    expect(found).toContainEqual({ index: 13, kind: "bull" });
  });
  it("пивот без right баров не подтверждён", () => {
    const obv = [5, 4, 3, 2, 1, 0, 1];
    const found = findDivergences(obv, obv.map(() => 10), obv.map(() => 20));
    expect(found).toEqual([]);
  });
});
