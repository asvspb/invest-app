/**
 * @fileoverview Генерация сигналов Pro 5-Axis на закрытии бара (данные строго <= i).
 * Вынесено из chart-backtest.ts ради бюджета < 245 строк.
 */

import type { Candle, IndicatorPoint } from "./indicators";
import type { AtrProPoint, RsiProPoint, VolumeProPoint } from "./indicators-pro";
import type { ObvICalcResult } from "./obv-icalc";
import type { DonchianPoint, SupertrendPoint } from "./chart-trend-indicators";
import type { BacktestConfig } from "./chart-backtest-types";

const RVOL_BREAKOUT = 1.25;
const OBV_OUTFLOW_Z = -0.5;
const OBV_INFLOW_Z = 0.5;

export interface ObvFlowPoint { value: number; ma: number | null; zScore: number }

/** Явный отток: OBV под MA и z <= −0.5 (анти-отток, а не требование притока). */
export function isObvBearishOutflow(p: ObvFlowPoint | null | undefined): boolean {
  return p !== undefined && p !== null && p.ma !== null && p.value < p.ma && p.zScore <= OBV_OUTFLOW_Z;
}

/** Явный приток: OBV над MA и z >= +0.5. */
export function isObvBullishInflow(p: ObvFlowPoint | null | undefined): boolean {
  return p !== undefined && p !== null && p.ma !== null && p.value > p.ma && p.zScore >= OBV_INFLOW_Z;
}
const ANTI_CHASE_ATR = 2.5;
const FLAT_VOL_RANK = 30;
const FLAT_RVOL_ESCAPE = 1.8;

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
  hasVol: boolean;
}

export interface Signal {
  entry: "long" | "short" | null;
  exit: boolean;
  reason: string;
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
  const robustAtr = ctx.atr[i]?.robustAtr ?? null;
  const distAtr = ema !== null && robustAtr !== null && robustAtr > 0 ? (close - ema) / robustAtr : 0;
  const rvol = ctx.volume[i]?.rvol ?? null;
  const volRank = ctx.atr[i]?.volRank ?? null;
  const obvPoint = ctx.obv?.points[i];
  const mansfieldPct = ctx.mansfield?.get(candles[i]!.date) ?? null;

  const sma200Long = !config.useSma200Filter || (sma200 !== null ? close > sma200 : true);
  // Анти-отток: блокируем Long только при ЯВНОМ оттоке; нейтральный OBV не мешает.
  const obvLong = !config.useObvFilter || !ctx.hasVol || !isObvBearishOutflow(obvPoint);
  const rvolOk = !config.useRvolFilter || !ctx.hasVol || (rvol ?? 1) >= RVOL_BREAKOUT;
  const antiChLong = !config.useAntiChase || (distAtr <= ANTI_CHASE_ATR && (rsiValue ?? 50) < 75);
  const flatBreakOk = !config.useFlatFilter || !isFlatNow(ctx, i) || !((volRank ?? 50) < FLAT_VOL_RANK) || (ctx.hasVol && (rvol ?? 0) >= FLAT_RVOL_ESCAPE);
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
  const breakoutLong = (dc.bullBreak || (st.flipped && st.dir === 1)) && st.dir === 1 && rvolOk && flatBreakOk && useSystem("breakout");
  const pullbackLong = sma200Long && st.dir === 1 && ema !== null
    && (candles[i]!.low <= ema * 1.005 || Math.abs(distAtr) <= 0.8) && close > ema
    && rsiValue !== null && rsiValue >= 40 && rsiValue <= 58 && rsiSlope > 0
    && prevRsi !== null && prevRsiSig !== null && prevRsi <= prevRsiSig && useSystem("pullback");
  if ((breakoutLong || pullbackLong) && sma200Long && obvLong && antiChLong && rsLong)
    return { entry: "long", exit: false, reason: breakoutLong ? "breakout" : "pullback" };

  if (config.allowShort) {
    const sma200Short = !config.useSma200Filter || (sma200 !== null ? close < sma200 : true);
    const obvShort = !config.useObvFilter || !ctx.hasVol || !isObvBullishInflow(obvPoint);
    const antiChShort = !config.useAntiChase || (distAtr >= -ANTI_CHASE_ATR && (rsiValue ?? 50) > 25);
    const rsShort = !config.useRsFilter || mansfieldPct === null || mansfieldPct < 0;
    const breakoutShort = (dc.bearBreak || (st.flipped && st.dir === -1)) && st.dir === -1 && rvolOk && flatBreakOk && useSystem("breakout");
    const pullbackShort = sma200Short && st.dir === -1 && ema !== null
      && (candles[i]!.high >= ema * 0.995 || Math.abs(distAtr) <= 0.8) && close < ema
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
