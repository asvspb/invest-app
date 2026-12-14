import { describe, expect, it } from "vitest";
import {
  WFO_MIN_HISTORY, WFO_TEST_BARS, WFO_TRAIN_BARS, runChartWalkForward, walkDsr, type ChartWalkForwardResult,
} from "../chart-walkforward";
import { runProBacktest } from "../chart-backtest";
import { DEFAULT_BACKTEST_CONFIG } from "../chart-backtest-types";
import type { Candle } from "../indicators";
import type { RuoniaPoint } from "../ruonia-curve";
import type { DividendRecord } from "../chart-total-return";

const dates = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => new Date(Date.UTC(2020, 0, 1) + i * 86_400_000).toISOString().slice(0, 10));

/** Пила: 40 баров роста по 1 %, затем 20 баров спада по 1 % — даёт пробои и флипы ST. */
function mkSaw(n: number): Candle[] {
  const ds = dates(n);
  let price = 100;
  return ds.map((date, i) => {
    const up = i % 60 < 40;
    price *= up ? 1.01 : 0.99;
    return { date, open: price * 0.999, high: price * 1.004, low: price * 0.995, close: price, volume: 1000 };
  });
}

function mkRuonia(n: number, ratePct = 10): RuoniaPoint[] {
  return dates(n).map((date) => ({ date, ratePct }));
}

function mkDividends(ds: string[], at: number[]): DividendRecord[] {
  return at.map((i) => ({ registryCloseDate: ds[i]!, value: 3, currency: "RUB" }));
}

describe("C4: insufficientHistory", () => {
  it("ряд короче 1008 баров → insufficientHistory: true, windows []", () => {
    const res = runChartWalkForward(mkSaw(WFO_MIN_HISTORY - 1), [], [], { secid: "SBER" });
    expect(res.insufficientHistory).toBe(true);
    expect(res.windows).toEqual([]);
    expect(res.fixed.netPct).toBeNull();
    expect(res.adaptive.netPct).toBeNull();
  });
});

describe("C4: окна, склейка OOS, DSR", () => {
  const N = 1300;
  const candles = mkSaw(N);
  const divs = mkDividends(dates(N), [300, 700, 900, 1200]);
  const ruonia = mkRuonia(N, 10);
  const base: ChartWalkForwardResult = runChartWalkForward(candles, divs, ruonia, { secid: "SBER" });

  it("2 окна (756..1008, 1008..1260), профиль выбран из сетки или default", () => {
    expect(base.insufficientHistory).toBe(false);
    expect(base.windows).toHaveLength(2);
    expect(base.windows[0]!.testStartDate).toBe(candles[WFO_TRAIN_BARS]!.date);
    expect(base.windows[0]!.testEndDate).toBe(candles[WFO_TRAIN_BARS + WFO_TEST_BARS - 1]!.date);
    for (const w of base.windows) {
      expect(w.profile).not.toBe("");
      expect(Number.isFinite(w.adaptiveNetPct)).toBe(true);
      expect(Number.isFinite(w.fixedNetPct)).toBe(true);
    }
    expect(base.trials).toBe(6);
  });

  it("склейка OOS: netPct === ∏(1 + win_k) − 1 для fixed и adaptive", () => {
    const prod = (xs: number[]): number => (xs.reduce((acc, x) => acc * (1 + x / 100), 1) - 1) * 100;
    expect(base.fixed.netPct!).toBeCloseTo(prod(base.windows.map((w) => w.fixedNetPct)), 6);
    expect(base.adaptive.netPct!).toBeCloseTo(prod(base.windows.map((w) => w.adaptiveNetPct)), 6);
    expect(base.deltaAdaptiveMinusFixedPp!).toBeCloseTo(base.adaptive.netPct! - base.fixed.netPct!, 9);
    const positive = base.windows.filter((w) => w.adaptiveNetPct > 0).length / base.windows.length * 100;
    expect(base.adaptive.profitableWindowsPct!).toBeCloseTo(positive, 6);
  });

  it("DSR: с nTrials=6 строго меньше, чем с nTrials=1, на положительном Sharpe", () => {
    const excess = [0.004, -0.001, 0.006, 0.002, -0.003, 0.005, 0.001, 0.004, -0.002, 0.003, 0.006, -0.001];
    const one = walkDsr(excess, 1);
    const six = walkDsr(excess, 6, 0.0004);
    expect(one).toBeGreaterThan(0.5);
    expect(six).toBeLessThan(one);
    expect(base.fixed.dsr).toBeGreaterThanOrEqual(0);
    expect(base.fixed.dsr).toBeLessThanOrEqual(1);
    expect(base.adaptive.dsr).toBeGreaterThanOrEqual(0);
    expect(base.adaptive.dsr).toBeLessThanOrEqual(1);
  });

  it("дневная шкала trialsSharpeVar: srDaily 0.03, nObs 4000, trials 6, var=(0.15/√252)² → 0.5 < DSR < 0.99", () => {
    const excess = Array.from({ length: 4000 }, (_, i) => (i % 2 === 0 ? 1.03 : -0.97)); // mean 0.03, sd ≈ 1
    const dsr = walkDsr(excess, 6, Math.pow(0.15 / Math.sqrt(252), 2));
    expect(dsr).toBeGreaterThan(0.5);
    expect(dsr).toBeLessThan(0.99);
  });

  it("zero-leakage: мутация цен/дивидендов/RUONIA после testStart не меняет выбор профиля на train", () => {
    const cut = WFO_TRAIN_BARS;
    const mutated = candles.map((c, i) => (i >= cut
      ? { ...c, open: c.open * 3, high: c.high * 3, low: c.low * 3, close: c.close * 3 } : c));
    const startDate = candles[cut]!.date;
    const mutatedDivs = divs.map((d) => (d.registryCloseDate >= startDate ? { ...d, value: 999 } : d));
    const mutatedRuonia = ruonia.map((p) => (p.date >= startDate ? { ...p, ratePct: 40 } : p));
    const res = runChartWalkForward(mutated, mutatedDivs, mutatedRuonia, { secid: "SBER" });
    expect(res.windows[0]!.profile).toBe(base.windows[0]!.profile);
  });
});

describe("C4: activeFromDate через config.startDate", () => {
  it("test-окно стартует капитал с 1.0, греется на train и не переносит позицию", () => {
    const candles = mkSaw(700);
    const startIdx = 500;
    const startDate = candles[startIdx]!.date;
    const res = runProBacktest(
      candles, "D", { ...DEFAULT_BACKTEST_CONFIG, useTotalReturn: true, divTaxPct: 13, cashYieldMode: "ruonia", secid: "SBER", startDate },
      {}, [], mkRuonia(700, 10),
    );
    expect(res.equityCurve[0]?.date).toBe(startDate);
    expect(res.equityCurve[0]?.strategyPct).toBe(0);
    expect(res.equityCurve[0]?.buyHoldPct).toBe(0);
    for (const trade of res.trades) expect(trade.entryDate >= startDate).toBe(true);
  });
});
