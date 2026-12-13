/**
 * @fileoverview Метрики «Тестера стратегий» (Этап 3): Net Profit/CAGR/DD/PF/WinRate/
 * Payoff/Sharpe/Sortino/Exposure, сравнение с Buy & Hold и 70/30 IS/OOS сплит.
 * Sharpe/Sortino аннуализированы по барам в год (D 252 / W 52 / M 12 / Y 1), rf = 0.
 */

import type {
  BacktestEquityPoint, BacktestMetrics, BacktestSplitMetrics, BacktestTrade, ChartTf,
} from "./chart-backtest-types";

const BARS_PER_YEAR: Record<ChartTf, number> = { D: 252, W: 52, M: 12, Y: 1 };
const OOS_SHARE = 0.3;
const IS_SHARE = 1 - OOS_SHARE;
const MIN_CAGR_DAYS = 30;
const MIN_SHARPE_BARS = 5;

function maxDrawdown(points: BacktestEquityPoint[], key: "strategyPct" | "buyHoldPct", capital = 1_000_000): number | null {
  let peak = -Infinity;
  let worst = 0;
  for (const p of points) {
    // Абсолютный капитал: деление на пик около нуля (strategyPct стартует с 0) взрывается.
    const abs = capital * (1 + p[key] / 100);
    peak = Math.max(peak, abs);
    if (peak > 0) worst = Math.min(worst, (abs / peak - 1) * 100);
  }
  return points.length > 0 ? worst : null;
}

/** Sharpe/Sortino по барным доходностям equity; null при < 5 баров или нулевой дисперсии. */
function sharpeSortino(curve: BacktestEquityPoint[], barsPerYear: number): { sharpe: number | null; sortino: number | null } {
  const rets: number[] = [];
  for (let i = 1; i < curve.length; i += 1) {
    const prev = curve[i - 1]!.strategyPct;
    if (prev !== 0) rets.push((curve[i]!.strategyPct - prev) / Math.abs(prev));
  }
  if (rets.length < MIN_SHARPE_BARS) return { sharpe: null, sortino: null };
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((acc, r) => acc + (r - mean) ** 2, 0) / rets.length;
  const sd = Math.sqrt(variance);
  const downside = rets.filter((r) => r < 0);
  const dsd = downside.length > 0
    ? Math.sqrt(downside.reduce((acc, r) => acc + r * r, 0) / rets.length)
    : 0;
  const ann = Math.sqrt(barsPerYear);
  return {
    sharpe: sd > 0 ? (mean / sd) * ann : null,
    sortino: dsd > 0 ? (mean / dsd) * ann : null,
  };
}

function splitMetrics(curve: BacktestEquityPoint[], trades: BacktestTrade[], capital = 1_000_000): BacktestSplitMetrics {
  const first = curve[0], last = curve.at(-1);
  const netProfitPct = first && last ? last.strategyPct - first.strategyPct : null;
  const buyHoldPct = first && last ? last.buyHoldPct - first.buyHoldPct : null;
  const grossProfit = trades.filter((t) => t.pnlRub > 0).reduce((a, t) => a + t.pnlRub, 0);
  const grossLoss = trades.filter((t) => t.pnlRub < 0).reduce((a, t) => a + t.pnlRub, 0);
  const profitFactor = grossLoss < 0 ? grossProfit / Math.abs(grossLoss) : null;
  return {
    netProfitPct, buyHoldPct,
    maxDrawdownPct: maxDrawdown(curve, "strategyPct", capital),
    profitFactor,
    tradesCount: trades.length,
  };
}

export interface MetricsInput {
  equityCurve: BacktestEquityPoint[];
  trades: BacktestTrade[];
  initialCapital: number;
  tf: ChartTf;
  /** Календарные дни активного окна (для CAGR). */
  calendarDays: number;
}

/** Полный расчёт метрик + 70/30 In-Sample / Out-of-Sample сплит (по exitDate сделок). */
export function computeBacktestMetrics(input: MetricsInput): BacktestMetrics & {
  splitDate: string | null; inSample: BacktestSplitMetrics; outOfSample: BacktestSplitMetrics; oosLowSample: boolean;
} {
  const { equityCurve, trades, initialCapital, tf, calendarDays } = input;
  const capital = initialCapital;
  const finalEquity = equityCurve.length > 0 ? initialCapital * (1 + equityCurve.at(-1)!.strategyPct / 100) : initialCapital;
  const buyHoldPct = equityCurve.at(-1)?.buyHoldPct ?? null;
  const netProfitPct = equityCurve.at(-1)?.strategyPct ?? null;
  const wins = trades.filter((t) => t.pnlPct > 0);
  const losses = trades.filter((t) => t.pnlPct < 0);
  const grossProfit = trades.filter((t) => t.pnlRub > 0).reduce((a, t) => a + t.pnlRub, 0);
  const grossLoss = trades.filter((t) => t.pnlRub < 0).reduce((a, t) => a + t.pnlRub, 0);
  const avgWinPct = wins.length > 0 ? wins.reduce((a, t) => a + t.pnlPct, 0) / wins.length : null;
  const avgLossPct = losses.length > 0 ? losses.reduce((a, t) => a + t.pnlPct, 0) / losses.length : null;
  const { sharpe, sortino } = sharpeSortino(equityCurve, BARS_PER_YEAR[tf]);
  const splitIdx = Math.floor(equityCurve.length * IS_SHARE);
  const splitDate = equityCurve[splitIdx]?.date ?? null;
  const inTrades = trades.filter((t) => splitDate !== null && t.exitDate < splitDate);
  const outTrades = trades.filter((t) => splitDate === null || t.exitDate >= splitDate);
  const inSample = splitMetrics(equityCurve.slice(0, Math.max(splitIdx, 1)), inTrades, capital);
  const outOfSample = splitMetrics(equityCurve.slice(splitIdx), outTrades, capital);
  return {
    netProfitPct, buyHoldPct,
    alphaPct: netProfitPct !== null && buyHoldPct !== null ? netProfitPct - buyHoldPct : null,
    cagrPct: calendarDays >= MIN_CAGR_DAYS && finalEquity > 0
      ? (Math.pow(finalEquity / initialCapital, 365.25 / calendarDays) - 1) * 100
      : null,
    maxDrawdownPct: maxDrawdown(equityCurve, "strategyPct"),
    buyHoldMaxDrawdownPct: maxDrawdown(equityCurve, "buyHoldPct"),
    profitFactor: grossLoss < 0 ? grossProfit / Math.abs(grossLoss) : (grossProfit > 0 ? null : 0),
    winRatePct: trades.length > 0 ? (wins.length / trades.length) * 100 : null,
    avgWinPct, avgLossPct,
    payoffRatio: avgLossPct !== null && avgLossPct < 0 && avgWinPct !== null ? avgWinPct / Math.abs(avgLossPct) : null,
    sharpe, sortino,
    exposurePct: equityCurve.length > 0 ? (100 * equityCurve.filter((p) => p.inPosition).length) / equityCurve.length : null,
    totalTrades: trades.length,
    totalFeesRub: trades.reduce((a, t) => a + t.feesRub, 0),
    splitDate, inSample, outOfSample,
    oosLowSample: outTrades.length < 3,
  };
}
