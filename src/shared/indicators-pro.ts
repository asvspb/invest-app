/**
 * @fileoverview Pro-индикаторы Этапа 1 (чистые функции, без DOM): Volume RVOL
 * с Lag-1 базой, Wilder RSI с EMA-сигналом, Winsorized ATR с VolRank 120.
 * Вынесено из indicators.ts ради бюджета < 250 строк (отклонение от ТЗ §2.3).
 */

import { applyLag1SpikeCap, median, percentileMidRank, type Candle } from "./indicators";

/** Потолок TR-спайка для ATR-семейства (volumePro/obv оставляют ×3.0). */
export const TR_SPIKE_CAP_MULT = 5.0;

/** ε-порог: значения ниже считаются нулевыми (защита от деления на 0). */
export const ATR_EPS = 1e-12;

/** Пол effAtr: множитель к медиане TR за 60 баров. */
export const ATR_FLOOR_FACTOR = 0.75;

/** Окно медианы TR для пола effAtr. */
export const ATR_FLOOR_WINDOW = 60;

/**
 * Единый floored effAtr: max(robustAtr, floor × medTr60). Один источник для
 * atrPro и supertrendPro — расчёт пола не дублируется (fix F-11).
 */
export function computeEffAtr(robustAtr: number | null, cleanTrWindow: number[], floorFactor = ATR_FLOOR_FACTOR): number | null {
  if (robustAtr === null) return null;
  if (cleanTrWindow.length === 0) return robustAtr;
  return Math.max(robustAtr, floorFactor * median(cleanTrWindow));
}

export interface VolumeProPoint {
  date: string;
  volume: number;
  base: number | null;
  rvol: number | null;
  tier: "high" | "normal" | "low";
  isUp: boolean;
  isCapped: boolean;
  /** Pace-нормализация неполного текущего бара (Этап B); только последний бар. */
  paceRvol?: number | null;
  isIncomplete?: boolean;
  paceGuard?: boolean;
  /** false — на этом баре объём отсутствует (undefined/NaN/<0), а не равен 0. */
  hasVolume?: boolean;
}

export const RVOL_HIGH = 1.8;
export const RVOL_LOW = 0.6;

/** Pro Volume: RVOL = реальный объём дня / Lag-1 устойчивая база (без искажения спайками). */
export function volumePro(candles: Candle[], period = 20, capMult = 3.0): VolumeProPoint[] {
  const hasVol = candles.map((c) => c.volume !== undefined && Number.isFinite(c.volume) && c.volume >= 0);
  const validVols: number[] = [];
  for (let i = 0; i < candles.length; i += 1) if (hasVol[i]) validVols.push(candles[i]!.volume!);
  if (validVols.reduce((a, b) => a + b, 0) <= 0) return [];
  // Пропуски undefined не засоряют Lag-1 медиану: cap считается только по validVols.
  const capped = applyLag1SpikeCap(validVols, period, capMult);
  let vi = -1;
  return candles.map((candle, i) => {
    if (!hasVol[i]) {
      return {
        date: candle.date, volume: 0, base: null, rvol: null, tier: "normal",
        isUp: candle.close >= candle.open, isCapped: false, hasVolume: false,
      };
    }
    vi += 1;
    const cap = capped[vi]!;
    const base = vi >= period - 1 && cap.base > 0 ? cap.base : null;
    const volume = validVols[vi]!;
    const rvol = base !== null ? volume / base : null;
    const tier = rvol !== null && rvol >= RVOL_HIGH ? "high" : rvol !== null && rvol <= RVOL_LOW ? "low" : "normal";
    return { date: candle.date, volume, base, rvol, tier, isUp: candle.close >= candle.open, isCapped: cap.isCapped, hasVolume: true };
  });
}

export interface RsiProPoint {
  date: string;
  value: number | null;
  signal: number | null;
  slope: number | null;
}

const FLAT_RSI = 50;

/** Классический Wilder RSI (14) + сигнальная EMA (9) + slope = value − signal. */
export function rsiPro(candles: Candle[], period = 14, signalPeriod = 9): RsiProPoint[] {
  const values: Array<number | null> = [];
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 0; i < candles.length; i += 1) {
    const candle = candles[i]!;
    if (i === 0) { values.push(null); continue; }
    const change = candle.close - candles[i - 1]!.close;
    const gain = Math.max(change, 0);
    const loss = Math.max(-change, 0);
    if (i <= period) {
      avgGain += gain / period;
      avgLoss += loss / period;
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
    }
    values.push(i < period ? null : avgLoss === 0 && avgGain === 0 ? FLAT_RSI : avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss));
  }
  // EMA-сигнал по валидным точкам, seed = SMA первых signalPeriod RSI.
  const valid = values.filter((v): v is number => v !== null);
  const k = 2 / (signalPeriod + 1);
  let seedSum = 0;
  let prev: number | null = null;
  let validSeen = 0;
  const signals: Array<number | null> = [];
  let vi = 0;
  for (const value of values) {
    if (value === null) { signals.push(null); continue; }
    validSeen += 1;
    seedSum += valid[vi]!;
    vi += 1;
    if (prev === null) {
      if (validSeen >= signalPeriod) { prev = seedSum / signalPeriod; signals.push(prev); }
      else signals.push(null);
    } else {
      prev = value * k + prev * (1 - k);
      signals.push(prev);
    }
  }
  return candles.map((candle, i) => ({
    date: candle.date,
    value: values[i] ?? null,
    signal: signals[i] ?? null,
    slope: values[i] !== null && signals[i] !== null ? values[i]! - signals[i]! : null,
  }));
}

export interface AtrProPoint {
  date: string;
  atr: number | null;
  robustAtr: number | null;
  atrPct: number | null;
  volRank: number | null;
  /** floored effAtr = max(robustAtr, 0.75 × medTr60); null до прогрева Wilder. */
  effAtr: number | null;
}

const MIN_RANK_POINTS = 20;

/** Pro ATR: сырой и Winsorized (Lag-1 cap ×5 на TR) Wilder ATR + VolRank 0..100 за 120 баров. */
export function atrPro(candles: Candle[], period = 14, rankWindow = 120, capMult = TR_SPIKE_CAP_MULT): AtrProPoint[] {
  const rawTr = candles.map((candle, i) => {
    if (i === 0) return candle.high - candle.low;
    const prevClose = candles[i - 1]!.close;
    return Math.max(candle.high - candle.low, Math.abs(candle.high - prevClose), Math.abs(candle.low - prevClose));
  });
  const capped = applyLag1SpikeCap(rawTr, 20, capMult);
  const cleanTr = capped.map((c) => c.clean);
  const wilder = (src: number[]): Array<number | null> => {
    const out: Array<number | null> = [];
    let sum = 0;
    let prev: number | null = null;
    for (let i = 0; i < src.length; i += 1) {
      sum += src[i]!;
      if (i >= period) sum -= src[i - period]!;
      if (i >= period - 1) prev = prev === null ? sum / period : (prev * (period - 1) + src[i]!) / period;
      out.push(prev);
    }
    return out;
  };
  const atr = wilder(rawTr);
  const robust = wilder(cleanTr);
  const atrPct = candles.map((candle, i) => {
    const r = robust[i] ?? null;
    return candle.close > 0 && r !== null ? (r / candle.close) * 100 : null;
  });
  const volRank = atrPct.map((value, i) => {
    if (value === null) return null;
    const window = atrPct.slice(Math.max(0, i + 1 - rankWindow), i + 1).filter((v): v is number => v !== null);
    if (window.length < MIN_RANK_POINTS) return null;
    return percentileMidRank(window, value);
  });
  return candles.map((candle, i) => ({
    date: candle.date, atr: atr[i] ?? null, robustAtr: robust[i] ?? null,
    atrPct: atrPct[i] ?? null, volRank: volRank[i] ?? null,
    effAtr: computeEffAtr(robust[i] ?? null, cleanTr.slice(Math.max(0, i + 1 - ATR_FLOOR_WINDOW), i + 1)),
  }));
}
