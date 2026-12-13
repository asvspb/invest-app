/**
 * @fileoverview Чистый симулятор «Тестера стратегий» Pro 5-Axis (Этап 3).
 * Железный инвариант: сигнал на закрытии бара i, исполнение строго на open[i + 1]
 * с проскальзыванием и комиссией. Long/Short, Volatility Position Sizing без плеча.
 */

import { calculateEMA, calculateSMA, type Candle, type IndicatorPoint } from "./indicators";
import { atrPro, rsiPro, volumePro, type AtrProPoint, type RsiProPoint, type VolumeProPoint } from "./indicators-pro";
import { calculateObvICalc, type ObvICalcResult } from "./obv-icalc";
import { donchianPro, supertrendPro, type DonchianPoint, type SupertrendPoint } from "./chart-trend-indicators";
import { computeBacktestMetrics } from "./chart-backtest-metrics";
import { signalAt } from "./chart-backtest-signals";
import type { BacktestConfig, BacktestEquityPoint, BacktestOpenPosition, BacktestResult, BacktestTrade, ChartTf } from "./chart-backtest-types";

export interface BacktestIndicators {
  supertrend?: SupertrendPoint[]; donchian?: DonchianPoint[];
  ema20?: IndicatorPoint[]; sma200?: IndicatorPoint[];
  rsi?: RsiProPoint[]; atr?: AtrProPoint[]; volume?: VolumeProPoint[];
  obv?: ObvICalcResult | null;
  /** Mansfield RS по дате (может отсутствовать — фильтр RS тогда не блокирует). */
  mansfieldByDate?: Map<string, number>;
}

interface OpenPosition {
  side: "long" | "short";
  entryDate: string; entryIndex: number; entryPrice: number;
  qty: number; entryFee: number; entryReason: string;
  cashReserve: number; notional: number; // резерв капитала после входа (long)
}

const MIN_WARMUP = 55;
const CALENDAR_DAY_MS = 86_400_000;

export function runProBacktest(candles: Candle[], tf: ChartTf, config: BacktestConfig, indicators: BacktestIndicators = {}): BacktestResult {
  const ctx = resolveSeries(candles, indicators);
  const equityCurve: BacktestEquityPoint[] = [];
  const trades: BacktestTrade[] = [];
  let tradeId = 0;
  let cash = config.initialCapital;
  let position: OpenPosition | null = null;
  let pendingEntry: "long" | "short" | null = null;
  let pendingExit = false;
  let pendingReason = "";
  let firstActiveClose = 0;
  const activeFrom = config.startDate ?? candles[Math.min(MIN_WARMUP, Math.max(0, candles.length - 1))]?.date ?? "";

  for (let i = 0; i < candles.length; i += 1) {
    const candle = candles[i]!;
    // 1. Исполнение отложенных ордеров по open[i]: сначала выход, потом вход.
    if (pendingExit && position) {
      const closed = closeAt(candle, i, config, position, ++tradeId);
      trades.push(closed.trade);
      cash = closed.cash;
      position = null;
    }
    pendingExit = false;
    if (pendingEntry && !position) {
      position = openAt(candle, i, pendingEntry, pendingReason, config, cash, ctx.st[i]);
      cash = position.cashReserve;
    }
    pendingEntry = null;

    // 2. Mark-to-Market по close[i], кривая с первого активного бара.
    const warm = ctx.st[i]?.value != null && i >= MIN_WARMUP && candle.date >= activeFrom;
    if (warm && firstActiveClose === 0) firstActiveClose = candle.close;
    if (warm) equityCurve.push(equityPoint(candle.date, candle.close, firstActiveClose, position, cash, config.initialCapital));

    // 3. Сигналы на закрытии i → ордера на i + 1.
    if (warm && i + 1 < candles.length) {
      const signal = signalAt(i, candles, ctx, config);
      if (position && signal.exit) pendingExit = true;
      else if (signal.entry && position?.side !== signal.entry) {
        if (position) pendingExit = true;
        pendingEntry = signal.entry;
        pendingReason = signal.reason;
      }
    }
  }

  const open = describeOpen(position, candles);
  const calendarDays = equityCurve.length > 1
    ? Math.max(1, Math.round((Date.parse(equityCurve.at(-1)!.date) - Date.parse(equityCurve[0]!.date)) / CALENDAR_DAY_MS))
    : 0;
  const metrics = computeBacktestMetrics({ equityCurve, trades, initialCapital: config.initialCapital, tf, calendarDays });
  return { equityCurve, trades, openPosition: open, metrics, splitDate: metrics.splitDate,
    inSample: metrics.inSample, outOfSample: metrics.outOfSample, oosLowSample: metrics.oosLowSample,
    finalEquity: equityCurve.length > 0 ? cash : config.initialCapital };
}

function resolveSeries(candles: Candle[], ind: BacktestIndicators) {
  return {
    st: ind.supertrend ?? supertrendPro(candles),
    dc: ind.donchian ?? donchianPro(candles),
    ema20: ind.ema20 ?? calculateEMA(candles, 20),
    sma200: ind.sma200 ?? calculateSMA(candles, 200),
    rsi: ind.rsi ?? rsiPro(candles),
    atr: ind.atr ?? atrPro(candles),
    volume: ind.volume ?? volumePro(candles),
    obv: ind.obv !== undefined ? ind.obv : calculateObvICalc(candles),
    mansfield: ind.mansfieldByDate,
    // Реальный биржевой объём: покрытие >= 50 % истории (1–2 прокси-бара не считаются).
    hasVol: candles.length > 0
      && candles.filter((c) => (c.volume ?? 0) > 0).length / candles.length >= 0.5,
  };
}

function equityPoint(date: string, close: number, firstClose: number, position: OpenPosition | null, cash: number, capital: number): BacktestEquityPoint {
  let equity = cash;
  if (position) {
    equity = position.side === "long"
      ? position.cashReserve + position.qty * close
      : Math.max(0, position.cashReserve + position.notional + position.qty * (position.entryPrice - close));
  }
  return {
    date,
    strategyPct: capital > 0 ? (equity / capital - 1) * 100 : 0,
    buyHoldPct: firstClose > 0 ? (close / firstClose - 1) * 100 : 0,
    drawdownPct: 0,
    inPosition: position !== null,
  };
}

function fillPrice(open: number, side: "buy" | "sell", slippageBps: number): number {
  const k = slippageBps / 10_000;
  return side === "buy" ? open * (1 + k) : open * (1 - k);
}

function openAt(candle: Candle, i: number, side: "long" | "short", reason: string, config: BacktestConfig, cash: number, st: SupertrendPoint | undefined): OpenPosition {
  const fill = fillPrice(candle.open, side === "long" ? "buy" : "sell", config.slippageBps);
  const maxQty = (cash / (1 + config.commissionPct / 100)) / fill;
  let qty = maxQty;
  if (config.useVolSizing) {
    const effAtr = st?.effAtr ?? fill * 0.02;
    const stopLine = st?.value ?? candle.close - Math.sign(1) * effAtr;
    const stopDist = Math.max(Math.abs(candle.close - stopLine), effAtr, fill * 0.005);
    const riskQty = (cash * (config.riskPct / 100)) / stopDist;
    qty = Math.min(riskQty, maxQty);
  }
  const notional = qty * fill;
  const entryFee = notional * (config.commissionPct / 100);
  return {
    side, entryDate: candle.date, entryIndex: i, entryPrice: fill, qty,
    entryFee, entryReason: reason,
    cashReserve: side === "long" ? Math.max(0, cash - notional - entryFee) : cash,
    notional,
  };
}

function closeAt(candle: Candle, i: number, config: BacktestConfig, position: OpenPosition, id: number): { trade: BacktestTrade; cash: number } {
  const fill = fillPrice(candle.open, position.side === "long" ? "sell" : "buy", config.slippageBps);
  const exitFee = position.qty * fill * (config.commissionPct / 100);
  const grossPnl = position.side === "long"
    ? position.qty * (fill - position.entryPrice)
    : position.qty * (position.entryPrice - fill);
  const netPnl = grossPnl - position.entryFee - exitFee;
  const cash = position.side === "long"
    ? position.qty * fill - exitFee
    : Math.max(0, position.cashReserve + position.notional + grossPnl - exitFee);
  return {
    trade: {
      id, side: position.side,
      entryDate: position.entryDate, exitDate: candle.date,
      entryPrice: position.entryPrice, exitPrice: fill, qty: position.qty,
      entryReason: position.entryReason, exitReason: "exit",
      pnlRub: netPnl,
      pnlPct: position.qty * position.entryPrice > 0 ? (netPnl / (position.qty * position.entryPrice)) * 100 : 0,
      feesRub: position.entryFee + exitFee,
      barsHeld: i - position.entryIndex,
    },
    cash,
  };
}

/* Сигналы — в chart-backtest-signals.ts (бюджет строк). */

function describeOpen(position: OpenPosition | null, candles: Candle[]): BacktestOpenPosition | null {
  if (!position) return null;
  const last = candles.at(-1)!;
  const dir = position.side === "long" ? 1 : -1;
  return {
    side: position.side, entryDate: position.entryDate, entryPrice: position.entryPrice,
    currentPrice: last.close,
    unrealizedPct: dir * ((last.close / position.entryPrice - 1) * 100),
    barsHeld: candles.length - 1 - position.entryIndex,
  };
}
