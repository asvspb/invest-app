/**
 * @fileoverview OBV-iCalc — расширенный OBV (порт Pine-скрипта «Pro Clean OBV»):
 * lag-1 фильтр объёмных спайков, взвешивание свечи (Hybrid/CLV/Body/классика),
 * 4 режима накопления, сглаживание с полосами Боллинджера и Z-score,
 * динамическая окраска режима и неперерисовывающиеся дивергенции.
 * Чистые функции: DOM не трогают.
 */

import { OBV_MIN_VOLUME_SHARE, type Candle } from "./indicators";

export type ObvICalcWeight = "hybrid" | "clv" | "body" | "classic";
export type ObvICalcMode = "cumulative" | "ema" | "normalized" | "rolling";
export type ObvICalcMa = "none" | "sma" | "ema" | "rma" | "wma" | "vwma";
/** Режим относительно MA/полос: для окраски линии и статус-метки. */
export type ObvICalcRegime = "breakout-up" | "breakout-down" | "up" | "down" | "neutral";

export interface ObvICalcParams {
  volCap: boolean;
  /** Период базы объёма (медиана/Clean SMA по предыдущим очищенным барам). */
  volCapPeriod: number;
  /** Потолок объёма = база × множитель. */
  volCapMult: number;
  /** Окно режимов EMA-Decayed / Normalized / Rolling и EMA-весов. */
  window: number;
  weight: ObvICalcWeight;
  mode: ObvICalcMode;
  ma: ObvICalcMa;
  maLen: number;
  /** Ширина полос Боллинджера в ст. отклонениях. */
  bbMult: number;
}

/** Настройка «среднесрок / дивергенции» из рекомендаций скрипта. */
// shortcut: параметры (веса/режим/сглаживание) зашиты в дефолты, UI настроек нет → docs/tech-debt.md (TD-51)
export const OBV_ICALC_DEFAULTS: ObvICalcParams = {
  volCap: true,
  volCapPeriod: 20,
  volCapMult: 3,
  window: 100,
  weight: "hybrid",
  mode: "cumulative",
  ma: "ema",
  maLen: 20,
  bbMult: 2,
};

export interface ObvICalcPoint {
  date: string;
  value: number;
  regime: ObvICalcRegime;
  ma: number | null;
  bbUpper: number | null;
  bbLower: number | null;
  zScore: number;
}

export interface ObvICalcDivergence {
  date: string;
  kind: "bull" | "bear";
}

export interface ObvICalcResult {
  points: ObvICalcPoint[];
  /** false = объёмов нет или покрытие ниже порога (панель не показываем). */
  hasVolume: boolean;
  /** Число баров, на которых сработал фильтр спайков, в окне базы. */
  spikes: number;
  divergences: ObvICalcDivergence[];
}

const SIGN = { UP: 1, DOWN: -1, FLAT: 0 } as const;
const HYBRID_CLV_SHARE = 0.5;
const PIVOT_LEFT = 5;
const PIVOT_RIGHT = 3;
const PIVOT_MIN_DIST = 5;
const PIVOT_MAX_DIST = 60;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const odd = sorted.length % 2 === 1;
  return odd ? sorted[mid] ?? 0 : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** Лаг-1 фильтр: база считается строго по предыдущим уже очищенным барам. */
export function cleanVolumes(candles: Candle[], params: ObvICalcParams): { clean: number[]; capped: boolean[] } {
  const clean: number[] = [];
  const capped: boolean[] = [];
  const expandSum = { total: 0 };
  for (const candle of candles) {
    const raw = candle.volume && candle.volume > 0 ? candle.volume : 0;
    const start = Math.max(0, clean.length - params.volCapPeriod);
    const baseSlice = clean.slice(start);
    const smaVol = baseSlice.length > 0 ? baseSlice.reduce((a, b) => a + b, 0) / baseSlice.length : 0;
    const medVol = baseSlice.length > 0 ? median(baseSlice) : 0;
    const expandAvg = clean.length > 0 ? expandSum.total / clean.length : 0;
    const base = params.volCap && (medVol > 0 || smaVol > 0)
      ? medVol > 0 ? medVol : smaVol
      : expandAvg;
    const maxVol = base * params.volCapMult;
    const isCapped = params.volCap && base > 0 && raw > maxVol;
    const value = isCapped ? maxVol : raw;
    clean.push(value);
    capped.push(isCapped);
    expandSum.total += value;
  }
  return { clean, capped };
}

/** Вклад свечи: направление close-to-close и/или положение закрытия в диапазоне. */
export function barWeight(candle: Candle, prevClose: number | undefined, weight: ObvICalcWeight): number {
  const chg = prevClose === undefined ? 0 : candle.close - prevClose;
  const closeSign = chg > 0 ? SIGN.UP : chg < 0 ? SIGN.DOWN : SIGN.FLAT;
  const range = candle.high - candle.low;
  const clv = range > 0 ? ((candle.close - candle.low) - (candle.high - candle.close)) / range : closeSign;
  const bodyRatio = range > 0 ? (candle.close - candle.open) / range : 0;
  switch (weight) {
    case "clv": return clv;
    case "body": return bodyRatio;
    case "classic": return closeSign;
    default: return HYBRID_CLV_SHARE * closeSign + HYBRID_CLV_SHARE * clv;
  }
}

/** EMA с посевом SMA первых `period` баров (как ta.ema); до посева — null. */
function emaSeries(values: number[], period: number): Array<number | null> {
  if (period <= 0) return values.map((v) => v);
  const out: Array<number | null> = [];
  let seedSum = 0;
  let prev: number | null = null;
  const k = 2 / (period + 1);
  for (let i = 0; i < values.length; i += 1) {
    seedSum += values[i] ?? 0;
    if (i >= period) seedSum -= values[i - period] ?? 0;
    if (i >= period - 1) {
      prev = prev === null ? seedSum / period : (values[i] ?? 0) * k + prev * (1 - k);
    }
    out.push(prev);
  }
  return out;
}

function smaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = [];
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i] ?? 0;
    if (i >= period) sum -= values[i - period] ?? 0;
    out.push(i >= period - 1 ? sum / period : null);
  }
  return out;
}

function rmaSeries(values: number[], period: number): Array<number | null> {
  if (period <= 0) return values.map((v) => v);
  const out: Array<number | null> = [];
  let prev: number | null = null;
  let seedSum = 0;
  const k = 1 / period;
  for (let i = 0; i < values.length; i += 1) {
    seedSum += values[i] ?? 0;
    if (i >= period) seedSum -= values[i - period] ?? 0;
    if (i >= period - 1) {
      const seed = seedSum / period;
      prev = prev === null ? seed : (values[i] ?? 0) * k + prev * (1 - k);
    }
    out.push(prev);
  }
  return out;
}

function wmaSeries(values: number[], period: number): Array<number | null> {
  const denom = (period * (period + 1)) / 2;
  return values.map((_, i) => {
    if (i < period - 1) return null;
    let weighted = 0;
    for (let j = 0; j < period; j += 1) weighted += (j + 1) * (values[i - period + 1 + j] ?? 0);
    return weighted / denom;
  });
}

function vwmaSeries(values: number[], volumes: number[], period: number): Array<number | null> {
  return values.map((_, i) => {
    if (i < period - 1) return null;
    let num = 0;
    let den = 0;
    for (let j = 0; j < period; j += 1) {
      const vol = volumes[i - j] ?? 0;
      num += (values[i - j] ?? 0) * vol;
      den += vol;
    }
    return den > 0 ? num / den : null;
  });
}

function smoothSeries(obv: number[], volumes: number[], params: ObvICalcParams): Array<number | null> {
  const len = params.maLen;
  switch (params.ma) {
    case "sma": return smaSeries(obv, len);
    case "ema": return emaSeries(obv, len);
    case "rma": return rmaSeries(obv, len);
    case "wma": return wmaSeries(obv, len);
    case "vwma": return vwmaSeries(obv, volumes, len);
    default: return obv.map(() => null);
  }
}

/** Популяционное стандартное отклонение по окну (как ta.stdev по умолчанию). */
function stdevSeries(values: number[], period: number): Array<number | null> {
  return values.map((_, i) => {
    if (i < period - 1) return null;
    const slice = values.slice(i - period + 1, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / period;
    const variance = slice.reduce((acc, v) => acc + (v - mean) ** 2, 0) / period;
    return Math.sqrt(variance);
  });
}

function accumulate(steps: number[], volumes: number[], params: ObvICalcParams): number[] {
  switch (params.mode) {
    case "ema": {
      const ema = emaSeries(steps, params.window);
      return ema.map((v) => (v === null ? 0 : v * params.window));
    }
    case "normalized": {
      const emaStep = emaSeries(steps, params.window);
      const emaVol = emaSeries(volumes, params.window);
      return emaStep.map((v, i) => {
        const vol = emaVol[i] ?? 0;
        return vol > 0 ? 100 * ((v ?? 0) / vol) : 0;
      });
    }
    case "rolling": {
      return smaSeries(steps, params.window).map((v) => (v === null ? 0 : (v ?? 0) * params.window));
    }
    default: {
      const out: number[] = [];
      let total = 0;
      for (const step of steps) { total += step; out.push(total); }
      return out;
    }
  }
}

/** Режим относительно MA и полос: пробой BB выше/ниже, иначе выше/ниже MA. */
function regimeOf(value: number, ma: number | null, bbUpper: number | null, bbLower: number | null): ObvICalcRegime {
  if (ma === null) return "neutral";
  if (bbUpper !== null && value > bbUpper) return "breakout-up";
  if (bbLower !== null && value < bbLower) return "breakout-down";
  return value >= ma ? "up" : "down";
}

function isPivot(values: number[], index: number, left: number, right: number, low: boolean): boolean {
  const value = values[index];
  if (value === undefined) return false;
  for (let j = 1; j <= left; j += 1) {
    const other = values[index - j];
    if (other === undefined) return false;
    if (low ? value > other : value < other) return false;
  }
  for (let j = 1; j <= right; j += 1) {
    const other = values[index + j];
    if (other === undefined) return false;
    if (low ? value > other : value < other) return false;
  }
  return true;
}

/**
 * Дивергенции по подтверждённым пивотам (right баров после — без перерисовки).
 * Обычные: цена делает ниже лоу, OBV — выше (бычья) и наоборот (медвежья).
 * Возвращает индексы пивотов — даты проставляет вызывающий.
 */
export function findDivergences(obv: number[], lows: number[], highs: number[]): Array<{ index: number; kind: "bull" | "bear" }> {
  const result: Array<{ index: number; kind: "bull" | "bear" }> = [];
  let prevLow: { index: number; obv: number; price: number } | null = null;
  let prevHigh: { index: number; obv: number; price: number } | null = null;
  for (let i = 0; i < obv.length; i += 1) {
    if (isPivot(obv, i, PIVOT_LEFT, PIVOT_RIGHT, true)) {
      const price = lows[i] ?? 0;
      if (prevLow && i - prevLow.index >= PIVOT_MIN_DIST && i - prevLow.index <= PIVOT_MAX_DIST
        && price < prevLow.price && (obv[i] ?? 0) > prevLow.obv) {
        result.push({ index: i, kind: "bull" });
      }
      prevLow = { index: i, obv: obv[i] ?? 0, price };
    }
    if (isPivot(obv, i, PIVOT_LEFT, PIVOT_RIGHT, false)) {
      const price = highs[i] ?? 0;
      if (prevHigh && i - prevHigh.index >= PIVOT_MIN_DIST && i - prevHigh.index <= PIVOT_MAX_DIST
        && price > prevHigh.price && (obv[i] ?? 0) < prevHigh.obv) {
        result.push({ index: i, kind: "bear" });
      }
      prevHigh = { index: i, obv: obv[i] ?? 0, price };
    }
  }
  return result;
}

/** Полный расчёт OBV-iCalc; при отсутствии объёмов — hasVolume = false. */
export function calculateObvICalc(candles: Candle[], params: ObvICalcParams = OBV_ICALC_DEFAULTS): ObvICalcResult {
  const withVolume = candles.filter((c) => typeof c.volume === "number" && c.volume > 0).length;
  const hasVolume = candles.length > 0 && withVolume / candles.length >= OBV_MIN_VOLUME_SHARE;
  if (!hasVolume) return { points: [], hasVolume: false, spikes: 0, divergences: [] };

  const { clean, capped } = cleanVolumes(candles, params);
  const steps: number[] = [];
  for (let i = 0; i < candles.length; i += 1) {
    const candle = candles[i]!;
    steps.push(barWeight(candle, i > 0 ? candles[i - 1]?.close : undefined, params.weight) * (clean[i] ?? 0));
  }
  const obv = accumulate(steps, clean, params);
  const ma = smoothSeries(obv, clean, params);
  const stdev = stdevSeries(obv, params.maLen);
  const points = candles.map((candle, i) => {
    const value = obv[i] ?? 0;
    const maValue = ma[i] ?? null;
    const sd = stdev[i] ?? null;
    const bbUpper = maValue !== null && sd !== null && params.ma !== "none" ? maValue + params.bbMult * sd : null;
    const bbLower = maValue !== null && sd !== null && params.ma !== "none" ? maValue - params.bbMult * sd : null;
    return {
      date: candle.date,
      value,
      regime: regimeOf(value, maValue, bbUpper, bbLower),
      ma: maValue,
      bbUpper,
      bbLower,
      zScore: sd !== null && sd > 0 && maValue !== null ? (value - maValue) / sd : 0,
    };
  });
  const windowStart = Math.max(0, capped.length - params.volCapPeriod);
  const spikes = capped.slice(windowStart).filter(Boolean).length;
  const divergences = findDivergences(obv, candles.map((c) => c.low), candles.map((c) => c.high))
    .map((d) => ({ kind: d.kind, date: candles[d.index]!.date }));
  return { points, hasVolume: true, spikes, divergences };
}
