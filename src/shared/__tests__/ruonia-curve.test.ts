import { describe, expect, it } from "vitest";
import {
  buildRuoniaLookup, ruoniaCoveragePct, stepDays, stepRiskFreeReturn, type RuoniaPoint,
} from "../ruonia-curve";
import { runProBacktest } from "../chart-backtest";
import { DEFAULT_BACKTEST_CONFIG, type BacktestConfig } from "../chart-backtest-types";
import type { BacktestIndicators } from "../chart-backtest";
import type { Candle, IndicatorPoint } from "../indicators";

const POINTS: RuoniaPoint[] = [
  { date: "2024-01-05", ratePct: 10 },
  { date: "2024-01-10", ratePct: 15 },
];

describe("C2: buildRuoniaLookup — каузальный LOCF", () => {
  const lookup = buildRuoniaLookup(POINTS);
  it("на выходных/между датами держится последняя ставка, до покрытия — 0", () => {
    expect(lookup.at("2024-01-04")).toBe(0);
    expect(lookup.at("2024-01-05")).toBe(10);
    expect(lookup.at("2024-01-07")).toBe(10);
    expect(lookup.at("2024-01-10")).toBe(15);
    expect(lookup.at("2024-02-01")).toBe(15);
    expect(lookup.firstDate).toBe("2024-01-05");
  });
  it("пустой массив → firstDate = null, at = 0", () => {
    const empty = buildRuoniaLookup([]);
    expect(empty.firstDate).toBeNull();
    expect(empty.at("2024-01-10")).toBe(0);
  });
});

describe("C2: шаг ставки и покрытие", () => {
  const lookup = buildRuoniaLookup(POINTS);
  it("шаг 3 дня при 10 %: (1.1)^(3/365.25) − 1, ставка по prevDate", () => {
    const expected = Math.pow(1.1, 3 / 365.25) - 1;
    expect(stepRiskFreeReturn("2024-01-05", "2024-01-08", lookup)).toBeCloseTo(expected, 12);
  });
  it("stepDays: зажатие [1, 30] и null при битых датах", () => {
    expect(stepDays("2024-01-05", "2024-01-05")).toBe(1);
    expect(stepDays("2024-01-05", "2024-03-05")).toBe(30);
    expect(stepDays("not-a-date", "2024-01-05")).toBeNull();
  });
  it("ruoniaCoveragePct: доля шагов с датой prevDate ≥ firstDate", () => {
    expect(ruoniaCoveragePct(["2024-01-04", "2024-01-05", "2024-01-06"], POINTS)).toBe(50);
    expect(ruoniaCoveragePct(["2024-01-01"], POINTS)).toBeNull();
    expect(ruoniaCoveragePct(["2024-01-05", "2024-01-06"], [])).toBeNull();
  });
});

/* --- Интеграция с runProBacktest: инвариант прогрева и Sharpe --- */

const rising = (n: number, step = 0.1, start = 100): number[] =>
  Array.from({ length: n }, (_, i) => start + i * step);
const dates = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10));

function mkCloses(closes: number[]): Candle[] {
  return closes.map((close, i) => ({
    date: dates(closes.length)[i]!,
    open: close - 0.25, high: close + 0.5, low: close - 0.5, close, volume: 1000,
  }));
}

function inject(breakAt: number | null, candles: Candle[]): BacktestIndicators {
  return {
    supertrend: candles.map((c) => ({ date: c.date, value: c.close - 2, dir: 1, effAtr: 1, flipped: false })),
    donchian: candles.map((c, i) => ({ date: c.date, entryHigh: c.close - 0.5, entryLow: c.close - 5,
      exitHigh: c.close + 5, exitLow: c.close - 5, mid: c.close, posPct: 50,
      bullBreak: i === breakAt, bearBreak: false, isDropOff: false })),
    ema20: candles.map((c): IndicatorPoint => ({ date: c.date, value: c.close - 1 })),
    sma200: candles.map((c): IndicatorPoint => ({ date: c.date, value: 0 })),
    rsi: candles.map((c) => ({ date: c.date, value: 50, signal: 50, slope: 0 })),
    atr: candles.map((c) => ({ date: c.date, atr: 1, robustAtr: 1, atrPct: 1, volRank: 50, effAtr: 1 })),
    volume: candles.map((c) => ({ date: c.date, volume: c.volume ?? 0, base: 1000, rvol: null, tier: "normal", isUp: true, isCapped: false })),
    obv: null,
  };
}

function cfg(over: Partial<BacktestConfig> = {}): BacktestConfig {
  return { ...DEFAULT_BACKTEST_CONFIG, entrySystem: "breakout", useSma200Filter: false, useObvFilter: false,
    useRvolFilter: false, useAntiChase: false, useFlatFilter: false, slippageBps: 0, ...over };
}

const flatCurve = (ratePct: number): RuoniaPoint[] =>
  dates(400).map((date) => ({ date, ratePct }));

describe("C2: RUONIA в runProBacktest — прогрев и мультипликативность", () => {
  // 300 баров, SMA 200 (warmup 200): кривая начинается с 200-го бара.
  const candles = mkCloses(rising(300, 0.1, 100));
  const ind = inject(null, candles);
  ind.sma200 = candles.map((c, i) => ({ date: c.date, value: i >= 200 ? 0 : null }));

  it("equityCurve[0] = 0 % и (1+IS)(1+OOS) = 1+Net в режиме RUONIA 16 %", () => {
    const r = runProBacktest(candles, "D",
      cfg({ useSma200Filter: true, cashYieldMode: "ruonia", cashYieldPct: 0 }), ind, [], flatCurve(16));
    expect(r.equityCurve[0]?.strategyPct).toBe(0);
    expect(r.metrics.ruoniaCoveragePct).toBe(100);
    const product = (1 + (r.inSample.netProfitPct ?? 0) / 100) * (1 + (r.outOfSample.netProfitPct ?? 0) / 100);
    expect(Math.abs(product - (1 + (r.metrics.netProfitPct ?? 0) / 100))).toBeLessThan(1e-4);
    // За ~100 дней на 16 % годовых капитал без сделок вырос ощутимо.
    expect(r.metrics.netProfitPct ?? 0).toBeGreaterThan(3);
  });

  it("Sharpe с переменной rf = RUONIA 16 % строго ниже, чем при rf = 0 на том же ряду", () => {
    const series = mkCloses(rising(90, 0.2, 100));
    const ind2 = inject(70, series);
    const zero = runProBacktest(series, "D", cfg({ cashYieldPct: 0, cashYieldMode: "fixed" }), ind2);
    const ruon = runProBacktest(series, "D", cfg({ cashYieldPct: 0, cashYieldMode: "ruonia" }), ind2, [], flatCurve(16));
    expect(zero.metrics.sharpe).not.toBeNull();
    expect(ruon.metrics.sharpe).not.toBeNull();
    expect(ruon.metrics.sharpe!).toBeLessThan(zero.metrics.sharpe!);
    // Exposure-Matched B&H тоже считается по шагам кривой (не по 0 %).
    expect(ruon.metrics.exposureMatchedPct).not.toBeNull();
  });
});
