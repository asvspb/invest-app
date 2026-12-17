/**
 * @fileoverview Pro Rolling VWAP (RVWAP / TWAP) + объёмно-взвешенные ±1σ/±2σ +
 * диагностика объёмного перекоса (чистые функции, без DOM). ТЗ 17.12.2026 §2.1:
 * окно в торговых барах, Lag-1 Spike Cap ×3, честный TWAP-фолбэк, 2-проходная σ,
 * Sigma Floor = 0.25 × effAtr, жёсткий warm-up гейт и симметричный hasSma-гейт.
 */

import { applyLag1SpikeCap, type Candle, type IndicatorPoint, type SpikeCapPoint } from "./indicators";
import { atrPro, type AtrProPoint } from "./indicators-pro";
import type { ChartTimeframe } from "./candles-aggregate";

export type RvwapWindowPreset = 21 | 63 | 126 | 252;
export type RvwapMode = "rvwap" | "twap";
export type RvwapSkewTone = "accum_low" | "overhead_high" | "balanced";
export type RvwapZone = "overheated" | "discount" | "at_vwap" | "above" | "below";

export const RVWAP_WINDOW_PRESETS: RvwapWindowPreset[] = [21, 63, 126, 252];
export const RVWAP_DEFAULT_WINDOW: RvwapWindowPreset = 63;
export const RVWAP_VOLUME_CAP_LEN = 20;
export const RVWAP_VOLUME_CAP_MULT = 3.0;
export const RVWAP_SIGMA_FLOOR_MULT = 0.25;
export const RVWAP_BAND1_MULT = 1.0;
export const RVWAP_BAND2_MULT = 2.0;
export const RVWAP_MIN_VOL_RATIO = 0.5;
export const RVWAP_SKEW_THRESHOLD_SIG = 0.15;
export const RVWAP_TOUCH_TOL_SIG = 0.25;
export const RVWAP_MIN_AWAY_BARS = 3;
export const RVWAP_SLOPE_LOOKBACK = 3;
export const RVWAP_EPS = 1e-12;

export interface RvwapOptions {
  windowBars?: number;
  capMult?: number;
  capLen?: number;
  sigmaFloorMult?: number;
  band1Mult?: number;
  band2Mult?: number;
  atrSeries?: AtrProPoint[];
  sma200Series?: IndicatorPoint[];
}

export interface RvwapPoint {
  date: string;
  mode: RvwapMode;
  value: number | null;
  smaEq: number | null;
  sdRaw: number | null;
  sdEff: number | null;
  upper1: number | null;
  lower1: number | null;
  upper2: number | null;
  lower2: number | null;
  zScore: number | null;
  distPct: number | null;
  volSkewSig: number | null;
  volSkewTone: RvwapSkewTone | null;
  zone: RvwapZone | null;
  isCapped: boolean;
  cappedInWindow: number;
  slopeDir: 1 | -1 | 0;
  pullback: "long" | "short" | null;
}

/** Пресет окна (в барах D) → фактическое окно на таймфрейме графика. */
export function getRvwapWindowForTf(preset: RvwapWindowPreset, tf: ChartTimeframe): number {
  if (tf === "D") return preset;
  if (tf === "W") return Math.max(5, Math.round(preset / 5));
  if (tf === "M") return Math.max(3, Math.round(preset / 21));
  return Math.max(2, Math.round(preset / 252));
}

function classifyZoneOf(zScore: number, band2: number, touchTol: number): RvwapZone {
  if (zScore >= band2) return "overheated";
  if (zScore <= -band2) return "discount";
  if (Math.abs(zScore) <= touchTol) return "at_vwap";
  return zScore > 0 ? "above" : "below";
}

function classifySkewOf(sig: number | null): RvwapSkewTone | null {
  if (sig === null) return null;
  if (sig <= -RVWAP_SKEW_THRESHOLD_SIG) return "accum_low";
  if (sig >= RVWAP_SKEW_THRESHOLD_SIG) return "overhead_high";
  return "balanced";
}

interface RvwapWork {
  win: number;
  sigmaFloorMult: number;
  band1Mult: number;
  band2Mult: number;
  touchTol: number;
  candles: Candle[];
  hlc3: number[];
  rawVols: number[];
  capped: SpikeCapPoint[];
  atr: AtrProPoint[];
  sma200?: IndicatorPoint[];
  barsAbove: number;
  barsBelow: number;
}

interface WindowStats {
  sumW: number;
  smaEq: number;
  value: number;
  useVol: boolean;
  mode: RvwapMode;
  sdRaw: number;
  cappedInWindow: number;
}

function windowStatsAt(i: number, w: RvwapWork): WindowStats {
  const start = i - w.win + 1;
  let sumW = 0;
  let sumPW = 0;
  let sumP = 0;
  let posVol = 0;
  let cappedInWindow = 0;
  for (let j = start; j <= i; j += 1) {
    const p = w.hlc3[j]!;
    const clean = w.capped[j]!.clean;
    sumW += clean;
    sumPW += p * clean;
    sumP += p;
    if (w.rawVols[j]! > 0) posVol += 1;
    if (w.capped[j]!.isCapped) cappedInWindow += 1;
  }
  const useVol = posVol / w.win >= RVWAP_MIN_VOL_RATIO && sumW > RVWAP_EPS;
  const smaEq = sumP / w.win;
  const value = useVol ? sumPW / sumW : smaEq;
  let sumVar = 0;
  for (let j = start; j <= i; j += 1) {
    const diff = w.hlc3[j]! - value;
    const weight = useVol ? w.capped[j]!.clean : 1;
    sumVar += weight * diff * diff;
  }
  const den = useVol ? sumW : w.win;
  const sdRaw = den > RVWAP_EPS ? Math.sqrt(Math.max(0, sumVar / den)) : 0;
  return { sumW, smaEq, value, useVol, mode: useVol ? "rvwap" : "twap", sdRaw, cappedInWindow };
}

function emptyWarmupPoint(date: string, isCapped: boolean): RvwapPoint {
  return {
    date, mode: "twap", value: null, smaEq: null, sdRaw: null, sdEff: null,
    upper1: null, lower1: null, upper2: null, lower2: null, zScore: null, distPct: null,
    volSkewSig: null, volSkewTone: null, zone: null, isCapped, cappedInWindow: 0, slopeDir: 0, pullback: null,
  };
}

function pointAt(i: number, w: RvwapWork, result: RvwapPoint[]): RvwapPoint {
  const candle = w.candles[i]!;
  if (i < w.win - 1) {
    w.barsAbove = 0;
    w.barsBelow = 0;
    return emptyWarmupPoint(candle.date, w.capped[i]!.isCapped);
  }
  const stats = windowStatsAt(i, w);
  const effAtr = w.atr[i]?.effAtr ?? null;
  const sdEff = effAtr !== null && effAtr > RVWAP_EPS ? Math.max(stats.sdRaw, w.sigmaFloorMult * effAtr) : stats.sdRaw;
  const upper1 = stats.value + w.band1Mult * sdEff;
  const lower1 = stats.value - w.band1Mult * sdEff;
  const upper2 = stats.value + w.band2Mult * sdEff;
  const lower2 = stats.value - w.band2Mult * sdEff;
  const zScore = sdEff > RVWAP_EPS ? (candle.close - stats.value) / sdEff : 0;
  const distPct = Math.abs(stats.value) > RVWAP_EPS ? ((candle.close - stats.value) / stats.value) * 100 : 0;
  const volSkewSig = stats.useVol && sdEff > RVWAP_EPS ? (stats.value - stats.smaEq) / sdEff : null;
  const volSkewTone = classifySkewOf(volSkewSig);
  const zone = classifyZoneOf(zScore, w.band2Mult, w.touchTol);
  const prevVal = result[i - RVWAP_SLOPE_LOOKBACK]?.value ?? null;
  const slopeDir: 1 | -1 | 0 = prevVal === null ? 0 : stats.value > prevVal ? 1 : stats.value < prevVal ? -1 : 0;
  const tol = w.touchTol * sdEff;
  const sma200Val = w.sma200?.[i]?.value ?? null;
  const hasSma = sma200Val !== null;
  const longOk = hasSma && candle.close > sma200Val! && slopeDir === 1
    && w.barsAbove >= RVWAP_MIN_AWAY_BARS && candle.low <= stats.value + tol && candle.close > stats.value;
  const shortOk = hasSma && candle.close < sma200Val! && slopeDir === -1
    && w.barsBelow >= RVWAP_MIN_AWAY_BARS && candle.high >= stats.value - tol && candle.close < stats.value;
  const pullback: "long" | "short" | null = longOk ? "long" : shortOk ? "short" : null;
  w.barsAbove = candle.low > stats.value + tol ? w.barsAbove + 1 : 0;
  w.barsBelow = candle.high < stats.value - tol ? w.barsBelow + 1 : 0;
  return {
    date: candle.date, mode: stats.mode, value: stats.value, smaEq: stats.smaEq, sdRaw: stats.sdRaw, sdEff,
    upper1, lower1, upper2, lower2, zScore, distPct, volSkewSig, volSkewTone, zone,
    isCapped: w.capped[i]!.isCapped, cappedInWindow: stats.cappedInWindow, slopeDir, pullback,
  };
}

export function rollingVwapPro(candles: Candle[], opts: RvwapOptions = {}): RvwapPoint[] {
  if (candles.length === 0) return [];
  const win = Math.max(2, Math.floor(opts.windowBars ?? RVWAP_DEFAULT_WINDOW));
  const hlc3 = candles.map((c) => (c.high + c.low + c.close) / 3);
  const rawVols = candles.map((c) => (Number.isFinite(c.volume) && (c.volume as number) > 0 ? (c.volume as number) : 0));
  const capped = applyLag1SpikeCap(rawVols, opts.capLen ?? RVWAP_VOLUME_CAP_LEN, opts.capMult ?? RVWAP_VOLUME_CAP_MULT);
  const atr = opts.atrSeries ?? atrPro(candles);
  const work: RvwapWork = {
    win,
    sigmaFloorMult: opts.sigmaFloorMult ?? RVWAP_SIGMA_FLOOR_MULT,
    band1Mult: opts.band1Mult ?? RVWAP_BAND1_MULT,
    band2Mult: opts.band2Mult ?? RVWAP_BAND2_MULT,
    touchTol: RVWAP_TOUCH_TOL_SIG,
    candles, hlc3, rawVols, capped, atr,
    sma200: opts.sma200Series, barsAbove: 0, barsBelow: 0,
  };
  const result: RvwapPoint[] = [];
  for (let i = 0; i < candles.length; i += 1) result.push(pointAt(i, work, result));
  return result;
}
