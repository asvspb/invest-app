/**
 * @fileoverview Метрики «Тестера стратегий» (Этап 3 + Этап B): Net Profit/CAGR/DD/PF/
 * WinRate/Payoff/Sharpe/Sortino (rf = доходность кэша), Calmar (MAR), Exposure-Matched
 * B&H и мультипликативный 70/30 IS/OOS сплит.
 * r[i] = eq[i]/eq[i-1] − 1 по абсолютному капиталу; Π(1 + r[i]) === finalEq/initialCapital.
 */

import type {
  BacktestEquityPoint, BacktestMetrics, BacktestSplitMetrics, BacktestTrade, ChartTf,
} from "./chart-backtest-types";

const BARS_PER_YEAR: Record<ChartTf, number> = { D: 252, W: 52, M: 12, Y: 1 };
const BARS_PER_YEAR_CRYPTO_D = 365;
const OOS_SHARE = 0.3;
const IS_SHARE = 1 - OOS_SHARE;
const MIN_CAGR_DAYS = 30;
const MIN_SHARPE_BARS = 5;
const STD_EPS = 1e-12;
const DD_EPS = 1e-9;
const OOS_MIN_TRADES = 10;
const CALENDAR_DAY_MS = 86_400_000;
const MAX_CASH_GAP_DAYS = 30;
const CASH_YEAR_DAYS = 365.25;

function equityAbs(points: BacktestEquityPoint[], capital: number): number[] {
  return points.map((p) => capital * (1 + p.strategyPct / 100));
}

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

function barsPerYear(tf: ChartTf, isCrypto: boolean): number {
  return tf === "D" && isCrypto ? BARS_PER_YEAR_CRYPTO_D : BARS_PER_YEAR[tf];
}

/** Sharpe/Sortino по excess-доходностям r[i] − rfBar; null при < 5 баров или нулевой дисперсии. */
function sharpeSortino(
  curve: BacktestEquityPoint[], capital: number, perYear: number, rfBar: number, rfSteps?: readonly number[] | null,
): { sharpe: number | null; sortino: number | null } {
  const eq = equityAbs(curve, capital);
  const rets: number[] = [];
  for (let i = 1; i < eq.length; i += 1) {
    const rf = rfSteps ? (rfSteps[i] ?? 0) : rfBar;
    if (eq[i - 1]! > 0) rets.push(eq[i]! / eq[i - 1]! - 1 - rf);
  }
  if (rets.length < MIN_SHARPE_BARS) return { sharpe: null, sortino: null };
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((acc, r) => acc + (r - mean) ** 2, 0) / rets.length;
  const sd = Math.sqrt(variance);
  const downsideDev = Math.sqrt(rets.reduce((acc, r) => acc + (r < 0 ? r * r : 0), 0) / rets.length);
  const ann = Math.sqrt(perYear);
  return {
    sharpe: sd > STD_EPS ? (mean / sd) * ann : null,
    sortino: downsideDev > STD_EPS ? (mean / downsideDev) * ann : null,
  };
}

/**
 * Exposure-Matched B&H: доля e в активе, остальное в кэше. При rfSteps (RUONIA) ставка
 * кэша берётся по шагу кривой, иначе — фиксированный cashYieldPct (календарно по барам).
 */
function exposureMatchedPct(
  curve: BacktestEquityPoint[], exposurePct: number | null, cashYieldPct: number, rfSteps?: readonly number[] | null,
): number | null {
  if (curve.length === 0 || exposurePct === null) return null;
  const e = exposurePct / 100;
  let emEq = 1;
  for (let i = 1; i < curve.length; i += 1) {
    const prevBh = curve[i - 1]!.buyHoldPct;
    const bhRet = prevBh === -100 ? 0 : (100 + curve[i]!.buyHoldPct) / (100 + prevBh) - 1;
    const days = Math.min(MAX_CASH_GAP_DAYS, Math.max(0,
      Math.round((Date.parse(curve[i]!.date) - Date.parse(curve[i - 1]!.date)) / CALENDAR_DAY_MS)));
    const cashStepRet = rfSteps
      ? (rfSteps[i] ?? 0)
      : cashYieldPct > 0 ? Math.pow(1 + cashYieldPct / 100, days / CASH_YEAR_DAYS) - 1 : 0;
    emEq *= 1 + e * bhRet + (1 - e) * cashStepRet;
  }
  return (emEq - 1) * 100;
}

function splitMetrics(curve: BacktestEquityPoint[], trades: BacktestTrade[], capital: number, straddling = 0): BacktestSplitMetrics {
  const eq = equityAbs(curve, capital);
  const netProfitPct = eq.length >= 2 ? (eq.at(-1)! / eq[0]! - 1) * 100 : null;
  const bhFirst = curve[0]?.buyHoldPct, bhLast = curve.at(-1)?.buyHoldPct;
  const buyHoldPct = curve.length >= 2 && bhFirst !== undefined && bhLast !== undefined ? bhLast - bhFirst : null;
  const grossProfit = trades.filter((t) => t.pnlRub > 0).reduce((a, t) => a + t.pnlRub, 0);
  const grossLoss = trades.filter((t) => t.pnlRub < 0).reduce((a, t) => a + t.pnlRub, 0);
  const profitFactor = grossLoss < 0 ? grossProfit / Math.abs(grossLoss) : null;
  return {
    netProfitPct, buyHoldPct,
    maxDrawdownPct: maxDrawdown(curve, "strategyPct", capital),
    profitFactor, tradesCount: trades.length, straddlingTradesCount: straddling,
  };
}

export interface MetricsInput {
  equityCurve: BacktestEquityPoint[];
  trades: BacktestTrade[];
  initialCapital: number;
  tf: ChartTf;
  isCrypto: boolean;
  /** Годовая доходность кэша, % — rf для Sharpe/Sortino и exposure-matched аналога. */
  cashYieldPct: number;
  /** Календарные дни активного окна (для CAGR). */
  calendarDays: number;
  /** Входов отменено gap-guard'ом. */
  skippedByGapCount: number;
  /** Фильтр SMA 200 заменён на ema20 > sma50 (мало истории). */
  shortHistoryFallback: boolean;
  /** ТФ M/Y не поддержан календарной нормировкой. */
  isUnsupportedTf: boolean;
  /** Доходность безрисковой ставки по шагам кривой (длина = equityCurve; [0] = 0); null — фикс. ставка. */
  rfSteps?: readonly number[] | null;
  /** Доля шагов, покрытая кривой RUONIA, %; null — режим fixed / нет кривой. */
  ruoniaCoveragePct?: number | null;
  /** Лонг-входов отменено Macro Regime Filter. */
  skippedByMacroCount?: number;
  /** Доля активных баров с найденным макро-режимом, %; null — нет ряда режима. */
  macroCoveragePct?: number | null;
}

/** Полный расчёт метрик + мультипликативный 70/30 IS/OOS сплит с атрибуцией сделок. */
export function computeBacktestMetrics(input: MetricsInput): BacktestMetrics & {
  splitDate: string | null; inSample: BacktestSplitMetrics; outOfSample: BacktestSplitMetrics; oosLowSample: boolean;
} {
  const { equityCurve, trades, initialCapital, tf, isCrypto, cashYieldPct, calendarDays,
    skippedByGapCount, shortHistoryFallback, isUnsupportedTf, rfSteps = null, ruoniaCoveragePct = null,
    skippedByMacroCount = 0, macroCoveragePct = null } = input;
  const capital = initialCapital;
  const finalEquity = equityCurve.length > 0 ? capital * (1 + equityCurve.at(-1)!.strategyPct / 100) : capital;
  const netProfitPct = equityCurve.at(-1)?.strategyPct ?? null;
  const buyHoldPct = equityCurve.at(-1)?.buyHoldPct ?? null;
  const wins = trades.filter((t) => t.pnlPct > 0);
  const losses = trades.filter((t) => t.pnlPct < 0);
  const grossProfit = trades.filter((t) => t.pnlRub > 0).reduce((a, t) => a + t.pnlRub, 0);
  const grossLoss = trades.filter((t) => t.pnlRub < 0).reduce((a, t) => a + t.pnlRub, 0);
  const avgWinPct = wins.length > 0 ? wins.reduce((a, t) => a + t.pnlPct, 0) / wins.length : null;
  const avgLossPct = losses.length > 0 ? losses.reduce((a, t) => a + t.pnlPct, 0) / losses.length : null;
  const perYear = barsPerYear(tf, isCrypto);
  const rfBar = cashYieldPct > 0 ? Math.pow(1 + cashYieldPct / 100, 1 / perYear) - 1 : 0;
  const { sharpe, sortino } = sharpeSortino(equityCurve, capital, perYear, rfBar, rfSteps);
  const exposurePct = equityCurve.length > 0
    ? (100 * equityCurve.filter((p) => p.inPosition).length) / equityCurve.length : null;
  const maxDrawdownPct = maxDrawdown(equityCurve, "strategyPct", capital);
  const cagrPct = calendarDays >= MIN_CAGR_DAYS && finalEquity > 0
    ? (Math.pow(finalEquity / capital, 365.25 / calendarDays) - 1) * 100 : null;
  const calmarRatio = cagrPct !== null && maxDrawdownPct !== null && maxDrawdownPct < -DD_EPS
    ? cagrPct / Math.abs(maxDrawdownPct) : null;
  const splitIdx = Math.floor(equityCurve.length * IS_SHARE);
  const splitDate = equityCurve[splitIdx]?.date ?? null;
  const isTrades = trades.filter((t) => splitDate !== null && t.entryDate < splitDate && t.exitDate < splitDate);
  const oosTrades = trades.filter((t) => splitDate === null || t.entryDate >= splitDate);
  const straddling = trades.filter((t) => splitDate !== null && t.entryDate < splitDate && t.exitDate >= splitDate);
  const inSample = splitMetrics(equityCurve.slice(0, Math.min(splitIdx + 1, equityCurve.length)), isTrades, capital);
  const outOfSample = splitMetrics(equityCurve.slice(splitIdx), oosTrades, capital, straddling.length);
  return {
    netProfitPct, buyHoldPct,
    alphaPct: netProfitPct !== null && buyHoldPct !== null ? netProfitPct - buyHoldPct : null,
    cagrPct, maxDrawdownPct, calmarRatio,
    buyHoldMaxDrawdownPct: maxDrawdown(equityCurve, "buyHoldPct", capital),
    profitFactor: grossLoss < 0 ? grossProfit / Math.abs(grossLoss) : (grossProfit > 0 ? null : 0),
    winRatePct: trades.length > 0 ? (wins.length / trades.length) * 100 : null,
    avgWinPct, avgLossPct,
    payoffRatio: avgLossPct !== null && avgLossPct < 0 && avgWinPct !== null ? avgWinPct / Math.abs(avgLossPct) : null,
    sharpe, sortino,
    exposureMatchedPct: exposureMatchedPct(equityCurve, exposurePct, cashYieldPct, rfSteps),
    exposurePct,
    totalTrades: trades.length,
    totalFeesRub: trades.reduce((a, t) => a + t.feesRub, 0),
    splitDate, inSample, outOfSample,
    oosLowSample: oosTrades.length < OOS_MIN_TRADES,
    skippedByGapCount, shortHistoryFallback, isUnsupportedTf, ruoniaCoveragePct,
    skippedByMacroCount, macroCoveragePct,
  };
}
