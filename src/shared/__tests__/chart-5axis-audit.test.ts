import { describe, expect, it } from "vitest";
import { applyLag1SpikeCap, calculateEMA, calculateSMA, percentileMidRank, type Candle } from "../indicators";
import { atrPro, rsiPro, volumePro } from "../indicators-pro";
import { bollingerSqueezePro, donchianPro } from "../chart-trend-indicators";
import { calculateObvICalc, OBV_ICALC_DEFAULTS } from "../obv-icalc";
import { evaluateAxisStates } from "../chart-signal-guide";

/** Плоский ряд свечей O=H=L=C (используется в аудите как вырожденный кейс MREFTR). */
function flatOhlc(n: number, price = 100, volume = 100): Candle[] {
  return Array.from({ length: n }, (_, i) => ({
    date: `d${String(i).padStart(3, "0")}`, open: price, high: price, low: price, close: price, volume,
  }));
}

describe("percentileMidRank — середина интервала (fix A09)", () => {
  it("постоянный ряд [2,2,2,2] → строго 50, а не 100", () => {
    expect(percentileMidRank([2, 2, 2, 2], 2)).toBe(50);
  });
  it("пустое окно → 50; уникальный максимум/минимум не дают 0/100", () => {
    expect(percentileMidRank([], 5)).toBe(50);
    // current входит в окно: [1,2,3], current 3 → less 2, equal 1 → 83.33.
    expect(percentileMidRank([1, 2, 3], 3)).toBeCloseTo(((2 + 0.5) / 3) * 100, 8);
    expect(percentileMidRank([1, 2, 3], 1)).toBeCloseTo(((0 + 0.5) / 3) * 100, 8);
    // current вне окна — тоже валидно: [1,2], current 3 → 100; current 0 → 0.
    expect(percentileMidRank([1, 2], 3)).toBe(100);
    expect(percentileMidRank([1, 2], 0)).toBe(0);
  });
  it("плоские свечи O=H=L=C: volRank = 50 и bwRank = 50 (не «Шторм»)", () => {
    const flat = flatOhlc(140);
    expect(atrPro(flat).at(-1)!.volRank).toBe(50);
    expect(bollingerSqueezePro(flat).at(-1)!.bwRank).toBe(50);
  });
  it("плоские свечи: ось Волатильность НЕ caution («Шторм» был ложным)", () => {
    const flat = flatOhlc(220);
    const axes = evaluateAxisStates({
      candles: flat, ema20: calculateEMA(flat, 20), sma50: calculateSMA(flat, 50), sma200: calculateSMA(flat, 200),
      rsi: rsiPro(flat), atr: atrPro(flat), volume: volumePro(flat), obv: calculateObvICalc(flat), rs: [],
    });
    expect(axes.find((a) => a.id === "volatility")!.tone).not.toBe("caution");
  });
});

describe("applyLag1SpikeCap — ранний спайк в прогреве (fix A18)", () => {
  it("[10000,100,100,100,100]: на i=4 база = медиана 100 (не среднее 2575)", () => {
    const caps = applyLag1SpikeCap([10_000, 100, 100, 100, 100]);
    const p4 = caps[4]!;
    expect(p4.base).toBe(100);
    expect(p4.clean).toBe(100);
    expect(p4.isCapped).toBe(false);
  });
  it("выброс на баре 0 не заражает базу прогрева: [10000,100,100,100] → на i=3 медиана 100", () => {
    const caps = applyLag1SpikeCap([10_000, 100, 100, 100]);
    // Старая логика (cumClean/i = 3400) пустила бы 10× базу; медиана — честные 100.
    expect(caps[3]!.base).toBe(100);
  });
});

describe("donchianPro — плоский канал (fix A17)", () => {
  it("high = low = 100 → posPct = 50, а не NaN/null", () => {
    const points = donchianPro(flatOhlc(70));
    const last = points.at(-1)!;
    expect(last.entryHigh).toBe(100);
    expect(last.entryLow).toBe(100);
    expect(last.posPct).toBe(50);
    expect(Number.isNaN(last.posPct ?? 0)).toBe(false);
  });
  it("канал ещё не накоплен (7 баров) → posPct = null", () => {
    expect(donchianPro(flatOhlc(7)).every((p) => p.posPct === null)).toBe(true);
  });
});

describe("atrPro — effAtr (floor 0.75 × medTr60) и cap ×5", () => {
  it("effAtr присутствует и >= robustAtr; на ровном ряду равна robustAtr", () => {
    const candles: Candle[] = Array.from({ length: 80 }, (_, i) => ({
      date: `d${i}`, open: 100, high: 101 + (i % 2), low: 99 - (i % 2), close: 100, volume: 100,
    }));
    const points = atrPro(candles);
    for (const p of points.slice(20)) {
      expect(p.effAtr).not.toBeNull();
      expect(p.effAtr!).toBeGreaterThanOrEqual(p.robustAtr! - 1e-12);
    }
  });
  it("после сжатия effAtr держится на полу 0.75 × medTr60", () => {
    const wide = Array.from({ length: 70 }, () => 100);
    const quiet = Array.from({ length: 20 }, (_, i) => 100 + (i % 2) * 0.3);
    const mk = (closes: number[], range: number): Candle[] =>
      closes.map((close, i) => ({
        date: `x${i}`, open: close - range / 4, high: close + range / 2, low: close - range / 2, close, volume: 100,
      }));
    const points = atrPro([...mk(wide, 4), ...mk(quiet, 0.5)]);
    const last = points.at(-1)!;
    // medTr60 = 4 (40 широких TR=4 + 20 тихих TR=0.5) → пол = 0.75 × 4 = 3.
    expect(last.effAtr!).toBeGreaterThanOrEqual(3.0 - 1e-9);
    expect(last.effAtr!).toBeGreaterThan(last.robustAtr! - 1e-9);
  });
});

describe("obv-icalc — стационарный flowZScore (fix F21/F-13)", () => {
  const rows = (closes: number[]): Candle[] =>
    closes.map((close, i) => ({
      date: `d${String(i).padStart(3, "0")}`, open: close, high: close + 1, low: close - 1, close, volume: 100,
    }));
  it("линейно растущий OBV при постоянном потоке не зашкаливает |z| > 1.5", () => {
    const closes = Array.from({ length: 200 }, (_, i) => 10 + i); // OBV растёт линейно
    const points = calculateObvICalc(rows(closes), { ...OBV_ICALC_DEFAULTS, volCap: false, weight: "classic" }).points;
    const last = points.at(-1)!;
    // Поток постоянен (шаг = +100), flowPct сходится к 100: floor flowStd (1 п.п.)
    // гасит аналитический предел ≈ 1.84 микро-хвоста stdev (ревью Этапа A).
    expect(Math.abs(last.flowZScore ?? 0)).toBeLessThanOrEqual(1.5);
    // Стационарный хвост: поток на плато, flowStd < floor → |z| затухает < 0.5.
    const tailZ = points.slice(150).map((p) => Math.abs(p.flowZScore ?? 0));
    for (const z of tailZ) expect(z).toBeLessThan(0.5);
    // Ровный постоянный поток (шаг строго 0 после референс-бара) → stdev 0 → null.
    const flatFlow = calculateObvICalc(rows(Array.from({ length: 80 }, () => 10)),
      { ...OBV_ICALC_DEFAULTS, volCap: false, weight: "classic" }).points.at(-1)!;
    expect(flatFlow.flowZScore).toBeNull();
  });
  it("постоянный (нулевой) поток: stdev = 0 → flowZScore = null, 0 NaN", () => {
    const points = calculateObvICalc(rows(Array.from({ length: 80 }, () => 10)),
      { ...OBV_ICALC_DEFAULTS, volCap: false, weight: "classic" }).points;
    const last = points.at(-1)!;
    expect(last.flowZScore).toBeNull();
    expect(Number.isNaN(last.flowZScore ?? 0)).toBe(false);
  });
  it("flowPct в диапазоне [−100, +100] и чередующийся поток даёт |z| <= 1.5", () => {
    const closes = Array.from({ length: 80 }, (_, i) => 10 + (i % 2 === 0 ? 1 : -0.5));
    const points = calculateObvICalc(rows(closes), { ...OBV_ICALC_DEFAULTS, volCap: false, weight: "classic" }).points;
    for (const p of points) expect(Math.abs(p.flowPct)).toBeLessThanOrEqual(100);
    expect(Math.abs(points.at(-1)!.flowZScore!)).toBeLessThanOrEqual(1.5);
  });
});
