/**
 * @fileoverview Walk-Forward (WFO) и Deflated Sharpe Ratio (DSR) «Тестера стратегий» (C4).
 * Окна на D: train 756 / test 252 / step 252 (минимум 1008 баров). 2 режима: Fixed-default
 * Rolling OOS и 6-profile WFO (сетка 2×3, выбор на train по excess Sharpe vs RUONIA).
 * Zero-leakage: train — candles.slice(0, testStart) + фильтр дивидендов/RUONIA по trainLastDate;
 * test стартует капитал с 1.0 через config.startDate. Чистый модуль: без DOM/сети/SQLite.
 */

import { runProBacktest } from "./chart-backtest";
import {
  DEFAULT_BACKTEST_CONFIG, type BacktestConfig, type BacktestEquityPoint, type ChartTf,
} from "./chart-backtest-types";
import type { DividendRecord } from "./chart-total-return";
import { buildRuoniaLookup, stepRiskFreeReturn, type RuoniaLookup, type RuoniaPoint } from "./ruonia-curve";
import { deflatedSharpeRatio, sampleMoments } from "./portfolio-walkforward";
import type { Candle } from "./indicators";

const TF: ChartTf = "D";
export const WFO_TRAIN_BARS = 756;
/** Прогрев индикаторов (SMA200) до начала rolling-train окна. */
export const WFO_TRAIN_WARMUP_BARS = 250;
export const WFO_TEST_BARS = 252;
export const WFO_STEP_BARS = 252;
export const WFO_MIN_HISTORY = WFO_TRAIN_BARS + WFO_TEST_BARS;
const MIN_TRAIN_TRADES = 3;
const BARS_PER_YEAR = 252;
const MIN_CAGR_DAYS = 30;
const MS_PER_DAY = 86_400_000;

export interface ChartWalkProfile {
  id: string;
  label: string;
  config: Partial<BacktestConfig>;
}

/** Фиксированная априорная сетка 2×3 (никакого брутфорса порогов). */
export const WFO_DEFAULT_GRID: readonly ChartWalkProfile[] = [
  { id: "donchian55+supertrend", label: "Donchian55 → Supertrend", config: { entryMode: "donchian55", entrySystem: "breakout", exitSystem: "supertrend" } },
  { id: "donchian55+donchian20", label: "Donchian55 → Donchian20", config: { entryMode: "donchian55", entrySystem: "breakout", exitSystem: "donchian20" } },
  { id: "donchian55+combo", label: "Donchian55 → Combo", config: { entryMode: "donchian55", entrySystem: "breakout", exitSystem: "both" } },
  { id: "supertrend+supertrend", label: "Supertrend → Supertrend", config: { entryMode: "supertrend", entrySystem: "breakout", exitSystem: "supertrend" } },
  { id: "supertrend+donchian20", label: "Supertrend → Donchian20", config: { entryMode: "supertrend", entrySystem: "breakout", exitSystem: "donchian20" } },
  { id: "supertrend+combo", label: "Supertrend → Combo", config: { entryMode: "supertrend", entrySystem: "breakout", exitSystem: "both" } },
];

export interface WalkForwardWindow {
  index: number; testStartDate: string; testEndDate: string;
  /** id выбранного на train профиля ("default" — fallback по < 3 сделок). */
  profile: string; adaptiveNetPct: number; fixedNetPct: number; adaptiveBuyHoldPct: number; adaptiveTrades: number;
}

export interface ChartWalkForwardMetrics {
  netPct: number | null; cagrPct: number | null; maxDrawdownPct: number | null;
  sharpe: number | null; sortino: number | null; mar: number | null;
  oosTradesTotal: number; profitableWindowsPct: number | null; dsr: number; days: number;
}

export interface ChartWalkForwardResult {
  insufficientHistory: boolean; bars: number; windows: WalkForwardWindow[];
  fixed: ChartWalkForwardMetrics; adaptive: ChartWalkForwardMetrics;
  deltaAdaptiveMinusFixedPp: number | null; trials: number;
}

interface Accum {
  global: number[]; excess: number[]; windowReturns: number[];
  trades: number; firstDate: string | null; lastDate: string | null;
}

function newAcc(): Accum {
  return { global: [], excess: [], windowReturns: [], trades: 0, firstDate: null, lastDate: null };
}

function emptyMetrics(): ChartWalkForwardMetrics {
  return { netPct: null, cagrPct: null, maxDrawdownPct: null, sharpe: null, sortino: null,
    mar: null, oosTradesTotal: 0, profitableWindowsPct: null, dsr: 0, days: 0 };
}

/** Дневные excess-доходности окна: r[i] − rfStep[i] (rf по prevDate, zero look-ahead). */
function excessOfCurve(curve: readonly BacktestEquityPoint[], lookup: RuoniaLookup | null): number[] {
  const out: number[] = [];
  for (let i = 1; i < curve.length; i += 1) {
    const prev = 1 + curve[i - 1]!.strategyPct / 100;
    const cur = 1 + curve[i]!.strategyPct / 100;
    if (!(prev > 0)) continue;
    const rf = lookup ? stepRiskFreeReturn(curve[i - 1]!.date, curve[i]!.date, lookup) : 0;
    out.push(cur / prev - 1 - rf);
  }
  return out;
}

function accumulate(acc: Accum, res: ReturnType<typeof runProBacktest>, lookup: RuoniaLookup | null): void {
  const curve = res.equityCurve;
  if (curve.length === 0) return;
  const base = acc.global.length > 0 ? acc.global[acc.global.length - 1]! : 1;
  for (let i = 0; i < curve.length; i += 1) {
    acc.global.push(base * (1 + curve[i]!.strategyPct / 100));
  }
  acc.excess.push(...excessOfCurve(curve, lookup));
  const winNet = curve[curve.length - 1]!.strategyPct;
  acc.windowReturns.push(winNet);
  acc.trades += res.trades.length;
  if (acc.firstDate === null) acc.firstDate = curve[0]!.date;
  acc.lastDate = curve[curve.length - 1]!.date;
}

function maxDrawdownOf(series: readonly number[]): number | null {
  if (series.length === 0) return null;
  let peak = -Infinity;
  let worst = 0;
  for (const value of series) {
    peak = Math.max(peak, value);
    if (peak > 0) worst = Math.min(worst, (value / peak - 1) * 100);
  }
  return worst;
}

function sharpeSortinoOf(excess: readonly number[]): { sharpe: number | null; sortino: number | null; srDaily: number | null } {
  if (excess.length < 5) return { sharpe: null, sortino: null, srDaily: null };
  const mean = excess.reduce((a, b) => a + b, 0) / excess.length;
  const variance = excess.reduce((acc, r) => acc + (r - mean) ** 2, 0) / excess.length;
  const sd = Math.sqrt(variance);
  const downside = Math.sqrt(excess.reduce((acc, r) => acc + (r < 0 ? r * r : 0), 0) / excess.length);
  const ann = Math.sqrt(BARS_PER_YEAR);
  return {
    sharpe: sd > 1e-12 ? (mean / sd) * ann : null,
    sortino: downside > 1e-12 ? (mean / downside) * ann : null,
    srDaily: sd > 1e-12 ? mean / sd : null,
  };
}

function metricsOf(acc: Accum, trials: number, trialsSharpeVar: number): ChartWalkForwardMetrics {
  const { global, excess, windowReturns } = acc;
  const finalEq = global.length > 0 ? global[global.length - 1]! : 1;
  const netPct = global.length > 0 ? (finalEq - 1) * 100 : null;
  const maxDrawdownPct = maxDrawdownOf(global);
  const days = acc.firstDate !== null && acc.lastDate !== null
    ? (Date.parse(`${acc.lastDate}T00:00:00Z`) - Date.parse(`${acc.firstDate}T00:00:00Z`)) / MS_PER_DAY : 0;
  const cagrPct = netPct !== null && days >= MIN_CAGR_DAYS && finalEq > 0
    ? (Math.pow(finalEq, 365.25 / days) - 1) * 100 : null;
  const mar = cagrPct !== null && maxDrawdownPct !== null && maxDrawdownPct < -1e-9
    ? cagrPct / Math.abs(maxDrawdownPct) : null;
  const { sharpe, sortino, srDaily } = sharpeSortinoOf(excess);
  const moments = sampleMoments([...excess]);
  const dsr = srDaily !== null
    ? deflatedSharpeRatio(srDaily, excess.length, trials, trialsSharpeVar, moments.skew, moments.kurt) : 0;
  const profitableWindowsPct = windowReturns.length > 0
    ? (windowReturns.filter((r) => r > 0).length / windowReturns.length) * 100 : null;
  return { netPct, cagrPct, maxDrawdownPct, sharpe, sortino, mar,
    oosTradesTotal: acc.trades, profitableWindowsPct, dsr, days };
}

/** Публичный helper DSR по склеенному ряду ежедневных excess-доходностей. */
export function walkDsr(excess: readonly number[], trials: number, trialsSharpeVar = 0): number {
  const { srDaily } = sharpeSortinoOf(excess);
  if (srDaily === null) return 0;
  const moments = sampleMoments([...excess]);
  return deflatedSharpeRatio(srDaily, excess.length, trials, trialsSharpeVar, moments.skew, moments.kurt);
}

/** Walk-Forward прогон: Fixed-default OOS и 6-profile WFO + DSR на склеенном OOS. */
export function runChartWalkForward(
  candles: Candle[],
  dividends: readonly DividendRecord[],
  ruonia: readonly RuoniaPoint[],
  options: { secid?: string; baseConfig?: Partial<BacktestConfig> } = {},
): ChartWalkForwardResult {
  const base: BacktestConfig = {
    ...DEFAULT_BACKTEST_CONFIG, useTotalReturn: true, divTaxPct: 13,
    cashYieldMode: "ruonia", cashYieldPct: 0, isCrypto: false, secid: options.secid,
    ...options.baseConfig,
  };
  if (candles.length < WFO_MIN_HISTORY) {
    return { insufficientHistory: true, bars: candles.length, windows: [],
      fixed: emptyMetrics(), adaptive: emptyMetrics(), deltaAdaptiveMinusFixedPp: null, trials: WFO_DEFAULT_GRID.length };
  }
  const windows: WalkForwardWindow[] = [];
  const fixedAcc = newAcc();
  const adaptiveAcc = newAcc();
  const trainSharpes = new Map<string, number[]>();
  let idx = 0;
  for (let testStart = WFO_TRAIN_BARS; testStart + WFO_TEST_BARS <= candles.length; testStart += WFO_STEP_BARS, idx += 1) {
    // Rolling train = ровно WFO_TRAIN_BARS свежих баров до testStart (+ прогрев индикаторов до trainStart).
    const trainStart = testStart - WFO_TRAIN_BARS;
    const warmupStart = Math.max(0, trainStart - WFO_TRAIN_WARMUP_BARS);
    const trainCandles = candles.slice(warmupStart, testStart);
    const trainStartDate = candles[trainStart]!.date;
    const trainLastDate = trainCandles[trainCandles.length - 1]!.date;
    const trainDivs = dividends.filter((d) => d.registryCloseDate <= trainLastDate);
    const trainRuonia = ruonia.filter((p) => p.date <= trainLastDate);
    let best: { profile: ChartWalkProfile; cfg: BacktestConfig } | null = null;
    let bestSharpe = -Infinity;
    for (const profile of WFO_DEFAULT_GRID) {
      const profileCfg = { ...base, ...profile.config };
      const cfg = trainStart > 0 ? { ...profileCfg, startDate: trainStartDate } : profileCfg;
      const r = runProBacktest(trainCandles, TF, cfg, {}, trainDivs, trainRuonia);
      const sr = r.metrics.sharpe;
      if (sr !== null) {
        // DSR работает в дневной шкале: ann. Sharpe / √252.
        const list = trainSharpes.get(profile.id) ?? [];
        list.push(sr / Math.sqrt(BARS_PER_YEAR));
        trainSharpes.set(profile.id, list);
      }
      if (r.metrics.totalTrades >= MIN_TRAIN_TRADES && sr !== null && sr > bestSharpe) {
        best = { profile, cfg };
        bestSharpe = sr;
      }
    }
    const testEnd = testStart + WFO_TEST_BARS;
    const testStartDate = candles[testStart]!.date;
    const testCandles = candles.slice(0, testEnd);
    const testLastDate = testCandles[testCandles.length - 1]!.date;
    const testDivs = dividends.filter((d) => d.registryCloseDate <= testLastDate);
    const testRuonia = ruonia.filter((p) => p.date <= testLastDate);
    const lookup = base.cashYieldMode === "ruonia" && testRuonia.length > 0 ? buildRuoniaLookup(testRuonia) : null;
    const fixedRes = runProBacktest(testCandles, TF, { ...base, startDate: testStartDate }, {}, testDivs, testRuonia);
    const adaptiveRes = best
      ? runProBacktest(testCandles, TF, { ...best.cfg, startDate: testStartDate }, {}, testDivs, testRuonia)
      : fixedRes;
    accumulate(fixedAcc, fixedRes, lookup);
    accumulate(adaptiveAcc, adaptiveRes, lookup);
    const last = adaptiveRes.equityCurve[adaptiveRes.equityCurve.length - 1];
    windows.push({
      index: idx, testStartDate, testEndDate: testLastDate,
      profile: best?.profile.id ?? "default",
      adaptiveNetPct: last?.strategyPct ?? 0,
      fixedNetPct: fixedRes.equityCurve[fixedRes.equityCurve.length - 1]?.strategyPct ?? 0,
      adaptiveBuyHoldPct: last?.buyHoldPct ?? 0,
      adaptiveTrades: adaptiveRes.trades.length,
    });
  }
  const profileMeans = [...trainSharpes.values()]
    .filter((list) => list.length > 0)
    .map((list) => list.reduce((a, b) => a + b, 0) / list.length);
  const meanAll = profileMeans.length > 0 ? profileMeans.reduce((a, b) => a + b, 0) / profileMeans.length : 0;
  const trialsVar = profileMeans.length >= 2
    ? profileMeans.reduce((a, m) => a + (m - meanAll) ** 2, 0) / (profileMeans.length - 1) : 0;
  const fixed = metricsOf(fixedAcc, 1, 0);
  const adaptive = metricsOf(adaptiveAcc, WFO_DEFAULT_GRID.length, trialsVar);
  return {
    insufficientHistory: false, bars: candles.length, windows, fixed, adaptive,
    deltaAdaptiveMinusFixedPp: fixed.netPct !== null && adaptive.netPct !== null
      ? adaptive.netPct - fixed.netPct : null,
    trials: WFO_DEFAULT_GRID.length,
  };
}
