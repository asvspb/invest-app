/**
 * @fileoverview Чистый симулятор «Тестера стратегий» Pro 5-Axis (Этап 3 + Этап B).
 * Железный инвариант: сигнал на закрытии бара i, исполнение строго на open[i + 1]
 * с проскальзыванием и комиссией. Этап B: календарная нормировка ТФ, фиксированный warmup,
 * риск-модель Volatility Sizing с кризисным полом ATR и gap-guard, доходность кэша.
 */

import { calculateEMA, calculateSMA, type Candle, type IndicatorPoint } from "./indicators";
import { atrPro, rsiPro, volumePro, type AtrProPoint, type RsiProPoint, type VolumeProPoint } from "./indicators-pro";
import { getRvolPeriodForTf } from "./volume-rvol";
import { calculateObvICalc, type ObvICalcResult } from "./obv-icalc";
import { donchianPro, supertrendPro, type DonchianPoint, type SupertrendPoint } from "./chart-trend-indicators";
import { computeBacktestMetrics } from "./chart-backtest-metrics";
import { applyTotalReturn, isTotalReturnAdjusted, type DividendRecord } from "./chart-total-return";
import { CALENDAR_DAY_MS, accrueCash } from "./chart-backtest-cash";
import { buildRuoniaLookup, ruoniaCoveragePct, stepRiskFreeReturn, type RuoniaPoint } from "./ruonia-curve";
import { buildMacroRegimeIndex, lookupMacroRegime, type MacroRegimePoint } from "./macro-regime-series";
import { causalHasVol, getBacktestPeriods, signalAt, type SignalCtx } from "./chart-backtest-signals";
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
const WARMUP_HEADROOM = 20;
/** Кризисный пол риска: rawAtr × коэффициент (F8). */
const RISK_RAW_ATR_FLOOR = 0.6;
/** Gap-guard: отмена входа при гэпе больше этой доли riskAtr (F7). */
const GAP_CANCEL_MULT = 1.5;

export function runProBacktest(
  rawCandles: Candle[], tf: ChartTf, config: BacktestConfig,
  indicators: BacktestIndicators = {}, dividends: readonly DividendRecord[] = [], ruonia: readonly RuoniaPoint[] = [],
  macroRegime?: readonly MacroRegimePoint[],
): BacktestResult {
  const tr = applyTotalReturn(rawCandles, dividends, {
    enabled: config.useTotalReturn !== false,
    divTaxPct: config.divTaxPct ?? 13,
    secid: config.secid ?? null,
  });
  const candles = tr.candles as Candle[];
  // RUONIA: каузальный лукап (ставка берётся по prevDate — zero look-ahead).
  const ruoniaLookup = config.cashYieldMode === "ruonia" && ruonia.length > 0 ? buildRuoniaLookup(ruonia) : null;
  // Macro Regime Filter (M4): индекс режима по датам закрытия; lookup без look-ahead (см. macro-regime-series).
  const macroIndex = config.useMacroRegimeFilter && macroRegime && macroRegime.length > 0
    ? buildMacroRegimeIndex(macroRegime) : null;
  const periods = getBacktestPeriods(tf);
  // После TR внешние индикаторы невалидны; Mansfield RS привязан к датам — его сохраняем.
  const ctx = resolveSeries(candles, isTotalReturnAdjusted(tr.meta)
    ? (indicators.mansfieldByDate ? { mansfieldByDate: indicators.mansfieldByDate } : {})
    : indicators, periods, tf);
  const shortHistoryFallback = config.useSma200Filter && candles.length < periods.sma200 + WARMUP_HEADROOM;
  const sma200Series = shortHistoryFallback ? calculateSMA(candles, periods.sma50) : ctx.sma200;
  const simCtx: SignalCtx = { ...ctx, sma200: sma200Series };
  const warmStart = warmStartIndex(candles, simCtx, config.useSma200Filter);
  const activeFrom = config.startDate ?? candles[warmStart]?.date ?? "";
  const equityCurve: BacktestEquityPoint[] = [];
  const trades: BacktestTrade[] = [];
  let tradeId = 0, skippedByGapCount = 0, skippedByMacroCount = 0, macroSeen = 0, macroTotal = 0, cash = config.initialCapital;
  let position: OpenPosition | null = null;
  let pendingEntry: "long" | "short" | null = null;
  let pendingReason = "", pendingExit = false, firstActiveClose = 0;
  // Кэш начисляется только с первого активного бара (иначе warmup ломает (1+IS)(1+OOS)=1+Net).
  let firstActiveIdx = warmStart;
  while (firstActiveIdx < candles.length && candles[firstActiveIdx]!.date < activeFrom) firstActiveIdx += 1;

  for (let i = 0; i < candles.length; i += 1) {
    const candle = candles[i]!;
    // 0. Доходность кэша на свободный капитал (или залог шорта; notional без процента).
    const accrued: { cash: number; position: OpenPosition | null } = i > firstActiveIdx
      ? accrueCash(candles[i - 1]!.date, candle.date, config, ruoniaLookup, position, cash)
      : { cash, position };
    cash = accrued.cash;
    position = accrued.position;
    // 1. Исполнение отложенных ордеров по open[i]: сначала выход, потом вход.
    if (pendingExit && position) {
      const closed = closeAt(candle, i, config, position, ++tradeId);
      trades.push(closed.trade);
      cash = closed.cash;
      position = null;
    }
    pendingExit = false;
    if (pendingEntry && !position) {
      const opened = openAt(candle, i, pendingEntry, pendingReason, config, cash, simCtx, candles[i - 1]);
      if (opened === null) skippedByGapCount += 1;
      else { position = opened; cash = position.cashReserve; }
    }
    pendingEntry = null;

    // 2. Mark-to-Market по close[i], кривая с первого активного бара.
    const warm = i >= warmStart && candle.date >= activeFrom;
    if (warm && firstActiveClose === 0) firstActiveClose = candle.close;
    if (warm) equityCurve.push(equityPoint(candle.date, candle.close, firstActiveClose, position, cash, config.initialCapital));

    // 3. Сигналы на закрытии i → ордера на i + 1.
    if (warm && i + 1 < candles.length) {
      const signal = signalAt(i, candles, simCtx, config);
      if (macroIndex !== null) {
        macroTotal += 1;
        if (lookupMacroRegime(macroIndex, candle.date, tf) !== undefined) macroSeen += 1;
      }
      if (signal.exit && position) {
        pendingExit = true;
      } else if (signal.entry && position?.side !== signal.entry) {
        if (signal.entry === "long" && macroIndex !== null
          && lookupMacroRegime(macroIndex, candle.date, tf)?.regime === "acute_stress") {
          // M4: acute_stress отменяет только НОВЫЙ лонг-вход; открытую позицию не трогает, шорты не блокирует.
          skippedByMacroCount += 1;
        } else {
          // Смена направления: позиция закрывается на open[i + 1], вход — на open[i + 1] того же бара.
          if (position) pendingExit = true;
          pendingEntry = signal.entry;
          pendingReason = signal.reason;
        }
      }
    }
  }

  const open = describeOpen(position, candles);
  const calendarDays = equityCurve.length > 1
    ? Math.max(1, Math.round((Date.parse(equityCurve.at(-1)!.date) - Date.parse(equityCurve[0]!.date)) / CALENDAR_DAY_MS))
    : 0;
  // Доходность безрисковой ставки по шагам кривой (для Sharpe/Sortino и Exposure-Matched).
  const rfSteps = ruoniaLookup
    ? equityCurve.map((p, k) => (k === 0 ? 0 : stepRiskFreeReturn(equityCurve[k - 1]!.date, p.date, ruoniaLookup)))
    : null;
  const coverage = ruoniaLookup ? ruoniaCoveragePct(equityCurve.map((p) => p.date), ruonia) : null;
  const metrics = computeBacktestMetrics({
    equityCurve, trades, initialCapital: config.initialCapital, tf,
    isCrypto: config.isCrypto === true, cashYieldPct: config.cashYieldPct, calendarDays,
    skippedByGapCount, shortHistoryFallback, isUnsupportedTf: periods.isUnsupportedTf,
    rfSteps, ruoniaCoveragePct: coverage,
    skippedByMacroCount,
    macroCoveragePct: macroTotal > 0 ? (macroSeen / macroTotal) * 100 : null,
  });
  return { equityCurve, trades, openPosition: open, metrics, splitDate: metrics.splitDate,
    inSample: metrics.inSample, outOfSample: metrics.outOfSample, oosLowSample: metrics.oosLowSample,
    finalEquity: equityCurve.length > 0 ? cash : config.initialCapital, totalReturnMeta: tr.meta };
}

/** Первый бар, где все активные индикаторы прогреты (фиксированный warmup, F-05). */
function warmStartIndex(candles: Candle[], ctx: SignalCtx, useSma200Filter: boolean): number {
  const start = Math.min(MIN_WARMUP, Math.max(0, candles.length - 1));
  for (let i = start; i < candles.length; i += 1) {
    const stOk = ctx.st[i]?.value != null;
    const dcOk = ctx.dc[i]?.entryHigh != null;
    const smaOk = !useSma200Filter || ctx.sma200[i]?.value != null;
    if (stOk && dcOk && smaOk) return i;
  }
  return start;
}

function resolveSeries(candles: Candle[], ind: BacktestIndicators, periods: ReturnType<typeof getBacktestPeriods>, tf: ChartTf) {
  return {
    st: ind.supertrend ?? supertrendPro(candles),
    dc: ind.donchian ?? donchianPro(candles, periods.dcEntry, periods.dcExit),
    ema20: ind.ema20 ?? calculateEMA(candles, periods.ema),
    sma200: ind.sma200 ?? calculateSMA(candles, periods.sma200),
    rsi: ind.rsi ?? rsiPro(candles),
    atr: ind.atr ?? atrPro(candles, 14, periods.rankWin),
    volume: ind.volume ?? volumePro(candles, getRvolPeriodForTf(tf)),
    obv: ind.obv !== undefined ? ind.obv : calculateObvICalc(candles),
    mansfield: ind.mansfieldByDate,
    hasVolBars: causalHasVol(candles),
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

/** Кризисный пол риска: max(effAtr, 0.6 × rawAtr); null-ы → 0. */
function riskAtrOf(ctx: SignalCtx, i: number): number {
  const eff = ctx.st[i]?.effAtr ?? null;
  const raw = ctx.atr[i]?.robustAtr ?? null;
  return Math.max(eff ?? 0, RISK_RAW_ATR_FLOOR * (raw ?? 0));
}

/**
 * Вход на баре i по open[i]: gap-guard и Volatility Sizing строго от fillPrice, без плеча.
 * Возвращает null при отмене гэпом (вызывающий инкрементирует skippedByGapCount).
 */
function openAt(
  candle: Candle, i: number, side: "long" | "short", reason: string,
  config: BacktestConfig, cash: number, ctx: SignalCtx, signalCandle: Candle | undefined,
): OpenPosition | null {
  const fill = fillPrice(candle.open, side === "long" ? "buy" : "sell", config.slippageBps);
  const signalClose = signalCandle?.close ?? candle.open;
  const stLine = ctx.st[i - 1]?.value ?? null;
  const riskAtr = riskAtrOf(ctx, i - 1);
  if (gapCancelled(side, candle.open, fill, signalClose, stLine, riskAtr)) return null;
  let qty = (cash / (1 + config.commissionPct / 100)) / fill;
  if (config.useVolSizing) {
    // Спека B.2.3.3: actualStopDist = max(|fill − stLine|, riskAtr); плечо отсекается maxQty.
    const stopDist = Math.max(
      Math.abs(fill - (stLine ?? (side === "long" ? fill - riskAtr : fill + riskAtr))), riskAtr,
    );
    const riskQty = (cash * (config.riskPct / 100)) / stopDist;
    qty = Math.min(riskQty, qty);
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

/** Gap-guard (работает всегда): fill за Supertrend-линией или гэп > 1.5 × riskAtr. */
function gapCancelled(side: "long" | "short", open: number, fill: number, signalClose: number, stLine: number | null, riskAtr: number): boolean {
  const stSideOk = stLine !== null && (side === "long" ? fill <= stLine : fill >= stLine);
  const gapAbs = Math.abs(open - signalClose);
  const gapOk = riskAtr > 0 && gapAbs > GAP_CANCEL_MULT * riskAtr;
  return stSideOk || gapOk;
}

/** Закрытие позиции на open бара i; возвращает Trade и кэш после расчёта. */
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
  const trade: BacktestTrade = {
    id, side: position.side,
    entryDate: position.entryDate, exitDate: candle.date,
    entryPrice: position.entryPrice, exitPrice: fill, qty: position.qty,
    entryReason: position.entryReason, exitReason: "exit",
    pnlRub: netPnl,
    pnlPct: position.qty * position.entryPrice > 0 ? (netPnl / (position.qty * position.entryPrice)) * 100 : 0,
    feesRub: position.entryFee + exitFee,
    barsHeld: i - position.entryIndex,
  };
  return { trade, cash };
}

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
