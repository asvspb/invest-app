/**
 * @fileoverview Скользящие средние и ст. отклонение по числовому ряду (для OBV-iCalc):
 * SMA/EMA/RMA/WMA/VWMA с посевом SMA, популяционное stdev — чистые функции.
 */

export type MaSeriesKind = "none" | "sma" | "ema" | "rma" | "wma" | "vwma";

/** EMA с посевом SMA первых `period` баров (как ta.ema); до посева — null. */
export function emaSeries(values: number[], period: number): Array<number | null> {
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

export function smaSeries(values: number[], period: number): Array<number | null> {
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

export interface SmoothOptions {
  ma: MaSeriesKind;
  maLen: number;
}

/** Сглаживание ряда выбранным типом MA; "none" → null в каждой точке. */
export function smoothSeries(obv: number[], volumes: number[], opts: SmoothOptions): Array<number | null> {
  const len = opts.maLen;
  switch (opts.ma) {
    case "sma": return smaSeries(obv, len);
    case "ema": return emaSeries(obv, len);
    case "rma": return rmaSeries(obv, len);
    case "wma": return wmaSeries(obv, len);
    case "vwma": return vwmaSeries(obv, volumes, len);
    default: return obv.map(() => null);
  }
}

/** Популяционное стандартное отклонение по окну (как ta.stdev по умолчанию). */
export function stdevSeries(values: number[], period: number): Array<number | null> {
  return values.map((_, i) => {
    if (i < period - 1) return null;
    const slice = values.slice(i - period + 1, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / period;
    const variance = slice.reduce((acc, v) => acc + (v - mean) ** 2, 0) / period;
    return Math.sqrt(variance);
  });
}
