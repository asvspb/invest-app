/**
 * @fileoverview Генерация сигналов Pro 5-Axis на закрытии бара (данные строго <= i).
 * Вынесено из chart-backtest.ts ради бюджета строк. Этап B: стационарный flowZScore
 * в OBV-фильтрах, floored distAtr (effAtr), байпас !hasVol в анти-боковике,
 * причинное покрытие hasVol (скользящее окно 60 баров без look-ahead).
 */

import type { Candle, IndicatorPoint } from "./indicators";
import type { AtrProPoint, RsiProPoint, VolumeProPoint } from "./indicators-pro";
import type { ObvICalcResult } from "./obv-icalc";
import type { DonchianPoint, SupertrendPoint } from "./chart-trend-indicators";
import type { BacktestConfig, ChartTf } from "./chart-backtest-types";

const RVOL_BREAKOUT = 1.25;
const FLOW_OUT_Z = -0.5;
const FLOW_IN_Z = 0.5;
const ANTI_CHASE_ATR = 2.5;
const FLAT_VOL_RANK = 30;
const FLAT_RVOL_ESCAPE = 1.8;
const HAS_VOL_WINDOW = 60;
const HAS_VOL_SHARE = 0.5;

export interface ObvFlowPoint { flowZScore: number | null }

/** Явный отток: стационарный flowZScore <= −0.5 (анти-отток, а не требование притока). */
export function isObvBearishOutflow(p: ObvFlowPoint | null | undefined): boolean {
  return p !== undefined && p !== null && p.flowZScore !== null && p.flowZScore <= FLOW_OUT_Z;
}

/** Явный приток: flowZScore >= +0.5. */
export function isObvBullishInflow(p: ObvFlowPoint | null | undefined): boolean {
  return p !== undefined && p !== null && p.flowZScore !== null && p.flowZScore >= FLOW_IN_Z;
}

/** Календарная нормировка периодов индикаторов по ТФ (Этап B, B.2.4.5). */
export interface BacktestPeriods {
  ema: number; sma50: number; sma200: number;
  dcEntry: number; dcExit: number; rankWin: number; rsSma: number;
  isUnsupportedTf: boolean;
}

export function getBacktestPeriods(tf: ChartTf): BacktestPeriods {
  if (tf === "W") {
    return { ema: 10, sma50: 20, sma200: 40, dcEntry: 12, dcExit: 5, rankWin: 52, rsSma: 10, isUnsupportedTf: false };
  }
  if (tf === "M" || tf === "Y") {
    return { ema: 6, sma50: 12, sma200: 24, dcEntry: 6, dcExit: 3, rankWin: 24, rsSma: 6, isUnsupportedTf: true };
  }
  return { ema: 20, sma50: 50, sma200: 200, dcEntry: 55, dcExit: 20, rankWin: 120, rsSma: 50, isUnsupportedTf: false };
}

/** Причинное покрытие объёма: доля баров с volume > 0 в скользящем окне 60 баров. */
export function causalHasVol(candles: Candle[]): boolean[] {
  let positives = 0;
  return candles.map((_, i) => {
    positives += (candles[i]!.volume ?? 0) > 0 ? 1 : 0;
    const dropIdx = i - HAS_VOL_WINDOW;
    if (dropIdx >= 0) positives -= (candles[dropIdx]!.volume ?? 0) > 0 ? 1 : 0;
    const windowLen = Math.min(i + 1, HAS_VOL_WINDOW);
    return positives / windowLen >= HAS_VOL_SHARE;
  });
}

export interface SignalCtx {
  st: SupertrendPoint[];
  dc: DonchianPoint[];
  ema20: IndicatorPoint[];
  sma200: IndicatorPoint[];
  rsi: RsiProPoint[];
  atr: AtrProPoint[];
  volume: VolumeProPoint[];
  obv: ObvICalcResult | null;
  mansfield: Map<string, number> | undefined;
  hasVolBars: boolean[];
}

export interface Signal {
  entry: "long" | "short" | null;
  exit: boolean;
  reason: string;
}

/** floored distAtr: делитель — effAtr (max(robustAtr, 0.75 × medTr60)), не голый robustAtr. */
function distAtrAt(close: number, ema: number | null, atrPoint: AtrProPoint | undefined): number | null {
  if (ema === null || !atrPoint) return null;
  const eff = atrPoint.effAtr ?? atrPoint.robustAtr;
  return eff !== null && eff > 0 ? (close - ema) / eff : null;
}

/** Сигналы на закрытии бара i — данные строго <= i (без look-ahead). */
export function signalAt(i: number, candles: Candle[], ctx: SignalCtx, config: BacktestConfig): Signal {
  const close = candles[i]!.close;
  const st = ctx.st[i]!;
  const dc = ctx.dc[i]!;
  const rsiPoint = ctx.rsi[i];
  const rsiValue = rsiPoint?.value ?? null;
  const rsiSlope = rsiPoint?.slope ?? 0;
  const prevRsi = ctx.rsi[i - 1]?.value ?? null;
  const prevRsiSig = ctx.rsi[i - 1]?.signal ?? null;
  const ema = ctx.ema20[i]?.value ?? null;
  const sma200 = ctx.sma200[i]?.value ?? null;
  const distAtr = distAtrAt(close, ema, ctx.atr[i]);
  const volPoint = ctx.volume[i];
  const rvol = volPoint?.rvol ?? null;
  const volIncomplete = volPoint?.isIncomplete === true;
  const volMissing = volPoint?.hasVolume === false;
  const volRank = ctx.atr[i]?.volRank ?? null;
  const obvPoint = ctx.obv?.points[i];
  const mansfieldPct = ctx.mansfield?.get(candles[i]!.date) ?? null;
  const hasVol = ctx.hasVolBars[i] ?? false;

  const sma200Long = !config.useSma200Filter || (sma200 !== null ? close > sma200 : true);
  // Анти-отток: блокируем Long только при ЯВНОМ оттоке; нейтральный flow не мешает.
  const obvLong = !config.useObvFilter || !hasVol || !isObvBearishOutflow(obvPoint);
  const rvolOk = !config.useRvolFilter || !hasVol || volIncomplete || volMissing || (rvol ?? 1) >= RVOL_BREAKOUT;
  const antiChLong = !config.useAntiChase || ((distAtr ?? 0) <= ANTI_CHASE_ATR && (rsiValue ?? 50) < 75);
  const flatBreakOk = !config.useFlatFilter || !hasVol || volMissing
    || !isFlatNow(ctx, i) || !((volRank ?? 50) < FLAT_VOL_RANK) || (rvol ?? 0) >= FLAT_RVOL_ESCAPE;
  const rsLong = !config.useRsFilter || mansfieldPct === null || mansfieldPct > 0;

  const stExitDown = st.flipped && st.dir === -1;
  const stExitUp = st.flipped && st.dir === 1;
  const exitLong = config.exitSystem === "supertrend" ? stExitDown
    : config.exitSystem === "donchian20" ? (dc.exitLow !== null && close < dc.exitLow)
    : stExitDown || (dc.exitLow !== null && close < dc.exitLow);
  const exitShort = config.exitSystem === "supertrend" ? stExitUp
    : config.exitSystem === "donchian20" ? (dc.exitHigh !== null && close > dc.exitHigh)
    : stExitUp || (dc.exitHigh !== null && close > dc.exitHigh);
  if (exitLong || exitShort) return { entry: null, exit: true, reason: "exit" };

  const useSystem = (system: "breakout" | "pullback"): boolean =>
    config.entrySystem === "combined" || config.entrySystem === system;
  const breakoutSignal = config.entryMode === "supertrend"
    ? st.flipped && st.dir === 1
    : config.entryMode === "donchian55" ? dc.bullBreak : dc.bullBreak || (st.flipped && st.dir === 1);
  const breakoutLong = breakoutSignal && st.dir === 1 && rvolOk && flatBreakOk && useSystem("breakout");
  const pullbackLong = sma200Long && st.dir === 1 && ema !== null
    && (candles[i]!.low <= ema * 1.005 || (distAtr !== null && Math.abs(distAtr) <= 0.8)) && close > ema
    && rsiValue !== null && rsiValue >= 40 && rsiValue <= 58 && rsiSlope > 0
    && prevRsi !== null && prevRsiSig !== null && prevRsi <= prevRsiSig && useSystem("pullback");
  if ((breakoutLong || pullbackLong) && sma200Long && obvLong && antiChLong && rsLong)
    return { entry: "long", exit: false, reason: breakoutLong ? "breakout" : "pullback" };

  if (config.allowShort) {
    const sma200Short = !config.useSma200Filter || (sma200 !== null ? close < sma200 : true);
    const obvShort = !config.useObvFilter || !hasVol || !isObvBullishInflow(obvPoint);
    const antiChShort = !config.useAntiChase || ((distAtr ?? 0) >= -ANTI_CHASE_ATR && (rsiValue ?? 50) > 25);
    const rsShort = !config.useRsFilter || mansfieldPct === null || mansfieldPct < 0;
    const breakoutShortSignal = config.entryMode === "supertrend"
      ? st.flipped && st.dir === -1
      : config.entryMode === "donchian55" ? dc.bearBreak : dc.bearBreak || (st.flipped && st.dir === -1);
    const breakoutShort = breakoutShortSignal && st.dir === -1 && rvolOk && flatBreakOk && useSystem("breakout");
    const pullbackShort = sma200Short && st.dir === -1 && ema !== null
      && (candles[i]!.high >= ema * 0.995 || (distAtr !== null && Math.abs(distAtr) <= 0.8)) && close < ema
      && rsiValue !== null && rsiValue <= 60 && rsiValue >= 42 && rsiSlope < 0
      && prevRsi !== null && prevRsiSig !== null && prevRsi >= prevRsiSig && useSystem("pullback");
    if ((breakoutShort || pullbackShort) && sma200Short && obvShort && antiChShort && rsShort)
      return { entry: "short", exit: false, reason: breakoutShort ? "breakout" : "pullback" };
  }
  return { entry: null, exit: false, reason: "" };
}

/** Боковик по Этапу 1: наклон EMA20 < 0,08 ATR/бар. */
function isFlatNow(ctx: SignalCtx, i: number): boolean {
  const emaNow = ctx.ema20[i]?.value ?? null;
  const emaPast = ctx.ema20[Math.max(0, i - 5)]?.value ?? null;
  const atr = ctx.atr[i]?.robustAtr ?? null;
  if (emaNow === null || emaPast === null || atr === null || atr <= 0) return false;
  return Math.abs(emaNow - emaPast) / 5 / atr < 0.08;
}
