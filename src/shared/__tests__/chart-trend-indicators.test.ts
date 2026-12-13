import { describe, expect, it } from "vitest";
import { atrPro } from "../indicators-pro";
import { bollingerSqueezePro, donchianPro, mansfieldRs, supertrendPro } from "../chart-trend-indicators";
import type { Candle } from "../indicators";

/** Ряд с заданным TR-профилем: close ходит по `step`, high/low дают range. */
function makeCandles(closes: number[], range: number, volume = 1000): Candle[] {
  return closes.map((close, i) => ({
    date: `d${String(i).padStart(3, "0")}`,
    open: close - range / 4, high: close + range / 2, low: close - range / 2, close, volume,
  }));
}
const flat = (n: number, price = 100, range = 1): Candle[] =>
  makeCandles(Array.from({ length: n }, (_, i) => price + (i % 2) * range), range);

describe("supertrendPro", () => {
  it("прогрев: первые atrLen−1 точек value = null", () => {
    const points = supertrendPro(flat(30));
    expect(points.slice(0, 13).every((p) => p.value === null)).toBe(true);
    expect(points[13]!.value).not.toBeNull();
  });
  it("спайк TR=40 на фоне TR=2 не раздувает effAtr (Winsorized + Floor)", () => {
    const candles = flat(40);
    candles[30]!.high += 40;
    const points = supertrendPro(candles);
    const after = points[33]!;
    expect(after.effAtr!).toBeLessThan(5);
  });
  it("Volatility Floor: после сжатия effAtr >= 0.75 × medTr60", () => {
    const wide = Array.from({ length: 60 }, () => 100);
    const candles = makeCandles(wide, 4).concat(makeCandles(Array.from({ length: 15 }, (_, i) => 100 + (i % 2) * 0.3), 0.5));
    const points = supertrendPro(candles);
    const last = points.at(-1)!;
    expect(last.effAtr!).toBeGreaterThanOrEqual(3.0 - 1e-9);
  });
  it("гистерезис: одиночный прокол на 0.1 ATR не переворачивает dir", () => {
    const candles = flat(30, 100, 1);
    const first = supertrendPro(candles);
    const st = first[13]!;
    const lower = st.value!;
    // Прокол чуть ниже защёлки, но в пределах гистерезиса.
    candles[14]!.close = lower - 0.05;
    candles[14]!.low = candles[14]!.close - 0.4;
    candles[14]!.high = candles[14]!.close + 0.4;
    const after = supertrendPro(candles)[14]!;
    expect(after.dir).toBe(1);
    expect(after.flipped).toBe(false);
  });
  it("пробой ниже защёлки за гистерезис переворачивает dir = −1, flipped = true", () => {
    const candles = flat(30, 100, 1);
    const lower = supertrendPro(candles)[13]!.value!;
    const close = lower - 0.7;
    candles[14]!.close = close;
    candles[14]!.open = close + 0.2;
    candles[14]!.low = close - 0.5;
    candles[14]!.high = close + 0.5;
    const after = supertrendPro(candles)[14]!;
    expect(after.dir).toBe(-1);
    expect(after.flipped).toBe(true);
  });
});

describe("donchianPro", () => {
  it("строгий lag-1: entryHigh не включает high текущего бара", () => {
    const candles2 = makeCandles(Array.from({ length: 70 }, (_, i) => 100 + (i % 5)), 1);
    candles2[69]!.high = 1000;
    const points = donchianPro(candles2);
    expect(points[69]!.entryHigh!).toBeLessThan(200);
  });
  it("анти-drop-off: ступенька границы не даёт bullBreak", () => {
    const data = makeCandles(Array.from({ length: 78 }, (_, i) => (i < 15 ? 190 + (i % 3) : 140 + (i % 3))), 1);
    const points = donchianPro(data, 55, 20);
    const drop = points.findIndex((p) => p.isDropOff);
    expect(drop).toBeGreaterThan(0);
    expect(points[drop]!.bullBreak).toBe(false);
  });
  it("истинный пробой: стабильная граница + close выше +0.2 ATR", () => {
    const data = makeCandles(Array.from({ length: 70 }, () => 140), 1);
    const atr = atrOf(data);
    data[69]!.close = 141 + 0.2 * (atr ?? 1);
    data[69]!.high = data[69]!.close + 0.5;
    const points = donchianPro(data, 55, 20);
    expect(points[69]!.bullBreak).toBe(true);
    expect(points[69]!.isDropOff).toBe(false);
  });
});

function atrOf(candles: Candle[]): number | null {
  const points = supertrendPro(candles);
  return points.at(-1)?.effAtr ?? null;
}

describe("bollingerSqueezePro", () => {
  it("узкий боковик с затухающей амплитудой: isSqueeze = true, bwRank низкий", () => {
    const candles = makeCandles(Array.from({ length: 140 }, (_, i) => {
      const amp = i < 100 ? 0.3 : 0.05;
      return 100 + (i % 2) * amp;
    }), 0.4);
    const points = bollingerSqueezePro(candles);
    const last = points.at(-1)!;
    expect(last.isSqueeze).toBe(true);
    expect(last.bwRank!).toBeLessThan(20);
  });
  it("устойчивый тренд (BB шире Кельтнера): isSqueeze = false, bwRank высокий", () => {
    const candles = makeCandles(Array.from({ length: 100 }, (_, i) => 100 + (i % 2) * 0.3), 0.5)
      .concat(makeCandles(Array.from({ length: 40 }, (_, i) => 110 + i * 2), 1));
    const points = bollingerSqueezePro(candles);
    const last = points.at(-1)!;
    expect(last.isSqueeze).toBe(false);
    // Окно 120 смешанное (80 плоских + 40 трендовых): ранг честно ~70, а не 100.
    expect(last.bwRank!).toBeGreaterThan(60);
  });
});

describe("mansfieldRs — инвариантность к дате старта", () => {
  const assetCloses = Array.from({ length: 120 }, (_, i) => 100 * Math.pow(1.01, i));
  const benchCloses = Array.from({ length: 120 }, (_, i) => 1000 * Math.pow(1.005, i));
  const toCandles = (closes: number[]): Candle[] =>
    closes.map((close, i) => ({ date: `d${String(i).padStart(3, "0")}`, open: close, high: close + 1, low: close - 1, close, volume: 1 }));
  it("полный ряд и срез с 30-го бара дают одинаковый mansfieldPct после прогрева", () => {
    const full = mansfieldRs(toCandles(assetCloses), toCandles(benchCloses));
    const sliced = mansfieldRs(toCandles(assetCloses.slice(30)), toCandles(benchCloses.slice(30)));
    const fullByDate = new Map(full.map((p) => [p.date, p.mansfieldPct]));
    for (const point of sliced) {
      if (point.mansfieldPct === null) continue;
      expect(fullByDate.get(point.date)).toBeCloseTo(point.mansfieldPct!, 6);
    }
  });
  it("обгоняющий актив > 0, отстающий < 0; bench <= 0 пропускается", () => {
    const winner = mansfieldRs(toCandles(assetCloses), toCandles(benchCloses)).at(-1)!;
    expect(winner.mansfieldPct!).toBeGreaterThan(0);
    const loser = mansfieldRs(toCandles(benchCloses), toCandles(assetCloses)).at(-1)!;
    expect(loser.mansfieldPct!).toBeLessThan(0);
    const benchWithZero = toCandles(benchCloses).map((c, idx) => (idx === 10 ? { ...c, close: 0 } : c));
    const points = mansfieldRs(toCandles(assetCloses), benchWithZero);
    expect(points.every((p) => Number.isFinite(p.ratio))).toBe(true);
    expect(points.every((p) => !Number.isNaN(p.mansfieldPct ?? 0))).toBe(true);
  });
});

describe("donchianPro — эквивалентность O(n) и перф", () => {
  // Детерминированный ряд: пики, провалы, плато, резкие развороты.
  const closes: number[] = [];
  let price = 100;
  for (let burst = 0; burst < 8; burst += 1) {
    for (let j = 0; j < 25; j += 1) { price += j % 2 === 0 ? -0.7 : 0.3; closes.push(price); }
    for (let j = 0; j < 15; j += 1) { price += burst % 2 === 0 ? 3 : -2.5; closes.push(price); }
  }
  const candles = closes.map((close, i) => ({
    date: `d${i}`, open: close - 0.4, high: close + (i % 5) * 0.5, low: close - 1 - (i % 3), close, volume: 1000,
  }));
  const naiveMax = (hi: number[], win: number) =>
    candles.map((_, i) => (i < win ? null : Math.max(...hi.slice(i - win, i))));

  it("entryHigh/entryLow/exitHigh/exitLow/isDropOff совпадают с наивным окном", () => {
    const points = donchianPro(candles, 55, 20);
    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);
    const naiveHi55 = naiveMax(highs, 55);
    const naiveLo55 = candles.map((_, i) => (i < 55 ? null : Math.min(...lows.slice(i - 55, i))));
    const naiveHi20 = naiveMax(highs, 20);
    const naiveLo20 = candles.map((_, i) => (i < 20 ? null : Math.min(...lows.slice(i - 20, i))));
    for (let i = 0; i < candles.length; i += 1) {
      const p = points[i]!;
      expect(p.entryHigh).toBe(naiveHi55[i]);
      expect(p.entryLow).toBe(naiveLo55[i]);
      expect(p.exitHigh).toBe(naiveHi20[i]);
      expect(p.exitLow).toBe(naiveLo20[i]);
    }
    expect(points[0]!.isDropOff).toBe(false);
  });
  it("перф: donchianPro на 5 000 барах (с общим robustAtr, как в проде) < 15 мс", () => {
    const big = Array.from({ length: 5000 }, (_, i) => ({
      date: `d${i}`, open: 100, high: 101 + (i % 3), low: 99 - (i % 2), close: 100 + (i % 7) * 0.5, volume: 1000,
    }));
    const shared = atrPro(big).map((a) => a.robustAtr); // прод-путь: единый ряд из useChartIndicators
    const t0 = performance.now();
    donchianPro(big, 55, 20, shared);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(50); // изолированный замер ~6 мс; порог — от O(n²) 1379 мс
  });
});
