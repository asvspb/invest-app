/**
 * @fileoverview Chart indicators — pure functions (no DOM): SMA/EMA by close, OBV,
 * index relative strength.
 */

export interface Candle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Absent when the source has no volume (MOEX indices, some external feeds). */
  volume?: number;
}

export interface IndicatorPoint {
  date: string;
  value: number | null;
}

const PERCENT = 100;

/** Точная медиана (отсортированная копия; чётная длина — среднее двух серединок). */
export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const odd = sorted.length % 2 === 1;
  return odd ? sorted[mid] ?? 0 : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

export interface SpikeCapPoint {
  clean: number;
  base: number;
  isCapped: boolean;
}

/**
 * Lag-1 устойчивый потолок выбросов: база (медиана окна предыдущих УЖЕ очищенных
 * значений, иначе среднее, иначе среднее всей истории) строго до текущего бара —
 * без самозаражения и залипания в 0. Один источник для Pro Clean OBV, RVOL и ATR.
 */
export function applyLag1SpikeCap(values: number[], period = 20, mult = 3.0): SpikeCapPoint[] {
  const cleanArr: number[] = [];
  const out: SpikeCapPoint[] = [];
  let cumClean = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = Number.isFinite(values[i]) && values[i]! > 0 ? values[i]! : 0;
    const prevWin = cleanArr.slice(Math.max(0, i - period), i);
    let base = 0;
    if (prevWin.length >= period) {
      const med = median(prevWin);
      const winMean = prevWin.reduce((a, b) => a + b, 0) / prevWin.length;
      base = med > 0 ? med : winMean > 0 ? winMean : i > 0 ? cumClean / i : 0;
    } else if (i >= 3) {
      // Прогрев 3..period-1: медиана окна защищает от заражения выбросом на баре 0.
      const med = median(prevWin);
      base = med > 0 ? med : cumClean / i;
    } else if (i > 0) {
      base = cumClean / i;
    }
    const maxVal = base * mult;
    const isCapped = base > 0 && v > maxVal;
    const clean = isCapped ? maxVal : v;
    cleanArr.push(clean);
    cumClean += clean;
    out.push({ clean, base, isCapped });
  }
  return out;
}

/**
 * Ранг текущего значения в окне, 0..100, середина интервала:
 * ((less + 0.5 × equal) / len) × 100. Пустое окно → 50.
 * Инвариант: постоянный ряд даёт ровно 50 (нейтрально), а не 100.
 */
export function percentileMidRank(values: number[], current: number): number {
  if (values.length === 0) return 50;
  let less = 0;
  let equal = 0;
  for (const v of values) {
    if (v < current) less += 1;
    else if (v === current) equal += 1;
  }
  return ((less + 0.5 * equal) / values.length) * 100;
}

/** Simple moving average of close; first period-1 points are null. */
export function sma(candles: Candle[], period: number): IndicatorPoint[] {
  if (period <= 0) return candles.map((c) => ({ date: c.date, value: null }));
  const result: IndicatorPoint[] = [];
  let sum = 0;
  for (let i = 0; i < candles.length; i += 1) {
    const candle = candles[i];
    if (!candle) continue;
    sum += candle.close;
    if (i >= period) {
      const dropped = candles[i - period];
      if (dropped) sum -= dropped.close;
    }
    result.push({ date: candle.date, value: i >= period - 1 ? sum / period : null });
  }
  return result;
}

export interface RsPoint {
  date: string;
  value: number;
}

/** RS = 100 × (A_t/A_0) / (B_t/B_0), aligned by common dates, base = first common date. */
export function relativeStrength(a: Candle[], b: Candle[]): RsPoint[] {
  const bByDate = new Map(b.map((point) => [point.date, point.close]));
  const pairs: Array<{ date: string; a: number; b: number }> = [];
  for (const candle of a) {
    const other = bByDate.get(candle.date);
    if (other !== undefined) pairs.push({ date: candle.date, a: candle.close, b: other });
  }
  const base = pairs[0];
  if (!base || base.a === 0 || base.b === 0) return [];
  return pairs.map((pair) => ({
    date: pair.date,
    value: (PERCENT * (pair.a / base.a)) / (pair.b / base.b),
  }));
}

/** Календарное окно «6 месяцев» в днях — не зависит от таймфрейма баров. */
export const RS_SIX_MONTH_DAYS = 183;

const MS_PER_DAY = 86_400_000;

/**
 * Изменение RS за календарные `lookbackDays` до последней точки, в %:
 * «RS +4.85 % к IMOEX за 6 мес». База — первая точка на границе окна или
 * позже (работает на любом таймфрейме: D, W, M). null, когда история короче
 * окна или база нулевая.
 */
export function rsChangePct(points: RsPoint[], lookbackDays: number = RS_SIX_MONTH_DAYS): number | null {
  const last = points.at(-1);
  if (!last || points.length === 0) return null;
  const cutoff = new Date(Date.parse(`${last.date}T00:00:00Z`) - lookbackDays * MS_PER_DAY)
    .toISOString().slice(0, 10);
  // История начинается внутри окна — полного покрытия «6 мес» нет, метка была бы ложью.
  if (points[0]!.date > cutoff) return null;
  const base = points.find((point) => point.date >= cutoff);
  if (!base || base.value === 0) return null;
  return (last.value / base.value - 1) * PERCENT;
}

/** SMA under the spec name; `sma` stays for existing callers. */
export const calculateSMA = sma;

/**
 * Exponential moving average of close, seeded with the SMA of the first
 * `period` bars; points before the seed are null.
 */
export function calculateEMA(candles: Candle[], period: number): IndicatorPoint[] {
  if (period <= 0) return candles.map((c) => ({ date: c.date, value: null }));
  const k = 2 / (period + 1);
  const seedPoints = sma(candles, period);
  let previous: number | null = null;
  return candles.map((candle, i) => {
    const seeded = seedPoints[i]?.value ?? null;
    if (previous === null) {
      previous = seeded;
      return { date: candle.date, value: seeded };
    }
    previous = candle.close * k + previous * (1 - k);
    return { date: candle.date, value: previous };
  });
}

export interface ObvResult {
  points: RsPoint[];
  /** false = the series has no usable volume (below the coverage threshold). */
  hasVolume: boolean;
}

/** A bar counts as "with volume" only when a positive number is present. */
export const OBV_MIN_VOLUME_SHARE = 0.8;

function volumeCoverage(candles: Candle[]): number {
  if (candles.length === 0) return 0;
  const withVolume = candles.filter((c) => typeof c.volume === "number" && c.volume > 0).length;
  return withVolume / candles.length;
}

/**
 * Classic On-Balance Volume: close up → +volume, down → −volume, unchanged → 0.
 * The first bar only sets the reference close (value 0).
 */
export function calculateOBV(candles: Candle[]): ObvResult {
  if (volumeCoverage(candles) < OBV_MIN_VOLUME_SHARE) return { points: [], hasVolume: false };
  let previousClose: number | null = null;
  let obv = 0;
  const points: RsPoint[] = [];
  for (const candle of candles) {
    if (previousClose !== null && candle.close > previousClose) obv += candle.volume ?? 0;
    else if (previousClose !== null && candle.close < previousClose) obv -= candle.volume ?? 0;
    previousClose = candle.close;
    points.push({ date: candle.date, value: obv });
  }
  return { points, hasVolume: true };
}
