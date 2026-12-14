/**
 * @fileoverview Трендовые и волатильностные Pro-индикаторы Этапа 2 (чистые функции):
 * Pro Supertrend (Robust ATR + Volatility Floor + Hysteresis), Pro Donchian 55/20
 * (CTA-асимметрия + ATR-буфер + анти-drop-off), Pro BB + Keltner Squeeze + Bandwidth
 * Percentile, Pro Mansfield RS. Переиспользуют applyLag1SpikeCap/atrPro.
 */

import { applyLag1SpikeCap, calculateEMA, calculateSMA, percentileMidRank, type Candle } from "./indicators";
import { ATR_FLOOR_WINDOW, atrPro, computeEffAtr, TR_SPIKE_CAP_MULT } from "./indicators-pro";

export interface SupertrendPoint { date: string; value: number | null; dir: 1 | -1; effAtr: number | null; flipped: boolean }

export interface SupertrendOpt { atrLen?: number; mult?: number; floorWindow?: number; floorFactor?: number; hystFactor?: number }

const SUPERTREND_DEFAULTS: Required<SupertrendOpt> = {
  atrLen: 14, mult: 3.0, floorWindow: 60, floorFactor: 0.75, hystFactor: 0.25,
};

/**
 * Pro Supertrend: Robust ATR (Lag-1 winsorized TR) + Volatility Floor
 * (0.75 × medTr60, единый computeEffAtr из atrPro) + защёлка стопа + гистерезис 0.25 ATR.
 */
export function supertrendPro(candles: Candle[], opt: SupertrendOpt = {}, robustAtrSeries?: Array<number | null>): SupertrendPoint[] {
  const p = { ...SUPERTREND_DEFAULTS, ...opt };
  const robust = robustAtrSeries
    ? robustAtrSeries.map((r) => ({ robustAtr: r }))
    : atrPro(candles, p.atrLen, 120, TR_SPIKE_CAP_MULT);
  const rawTr = candles.map((c, i) => {
    if (i === 0) return c.high - c.low;
    const prev = candles[i - 1]!.close;
    return Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev));
  });
  const cleanTr = applyLag1SpikeCap(rawTr, 20, TR_SPIKE_CAP_MULT).map((x) => x.clean);
  const out: SupertrendPoint[] = [];
  let dir: 1 | -1 = 1;
  let lower = 0;
  let upper = 0;
  let prevClose = 0;
  let prevLower = 0;
  let prevUpper = 0;
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i]!;
    const robustAtr = robust[i]?.robustAtr ?? null;
    if (robustAtr === null) { out.push({ date: c.date, value: null, dir, effAtr: null, flipped: false }); continue; }
    const medTr60 = cleanTr.slice(Math.max(0, i + 1 - Math.max(p.floorWindow, ATR_FLOOR_WINDOW)), i + 1);
    // robustAtr !== null → computeEffAtr не null; ?? для TS 7 (без as-приведений).
    const effAtr = computeEffAtr(robustAtr, medTr60, p.floorFactor) ?? robustAtr;
    const hl2 = (c.high + c.low) / 2;
    const basicUp = hl2 + p.mult * effAtr;
    const basicDn = hl2 - p.mult * effAtr;
    if (out.length > 0 && out[out.length - 1]!.value !== null) {
      const prevDir = dir;
      lower = prevDir === 1 ? Math.max(basicDn, prevLower) : basicDn;
      upper = prevDir === -1 ? Math.min(basicUp, prevUpper) : basicUp;
      const hyst = p.hystFactor * effAtr;
      const downFlip = prevDir === 1 && (c.close < lower - hyst || (c.close < lower && prevClose < prevLower));
      const upFlip = prevDir === -1 && (c.close > upper + hyst || (c.close > upper && prevClose > prevUpper));
      if (downFlip) dir = -1;
      else if (upFlip) dir = 1;
      const flipped = dir !== prevDir;
      if (flipped) { lower = basicDn; upper = basicUp; }
      out.push({ date: c.date, value: dir === 1 ? lower : upper, dir, effAtr, flipped });
    } else {
      dir = c.close >= hl2 ? 1 : -1;
      lower = basicDn;
      upper = basicUp;
      out.push({ date: c.date, value: dir === 1 ? lower : upper, dir, effAtr, flipped: false });
    }
    prevLower = lower;
    prevUpper = upper;
    prevClose = c.close;
  }
  return out;
}

/** O(n) скользящий lag-1 экстремум [i−win..i−1] на монотонном деке (head-индекс, без shift). */
export function slidingLag1Extreme(values: number[], win: number, isMax: boolean): Array<number | null> {
  const out: Array<number | null> = [];
  const idx: number[] = [];
  let head = 0;
  for (let i = 0; i < values.length; i += 1) {
    if (i >= win) {
      while (head < idx.length && idx[head]! < i - win) head += 1;
      out.push(idx[head] !== undefined ? values[idx[head]!]! : null);
    } else {
      out.push(null);
    }
    const v = values[i]!;
    while (idx.length > head && (isMax ? values[idx[idx.length - 1]!]! <= v : values[idx[idx.length - 1]!]! >= v)) idx.pop();
    idx.push(i); // текущий бар добавляется ПОСЛЕ чтения результата (строгий lag-1)
  }
  return out;
}

export interface DonchianPoint {
  date: string;
  entryHigh: number | null; entryLow: number | null;
  exitHigh: number | null; exitLow: number | null;
  mid: number | null; posPct: number | null;
  bullBreak: boolean; bearBreak: boolean; isDropOff: boolean;
}

const BREAK_ATR_BUFFER = 0.15;

/**
 * Pro Donchian: вход 55 / выход 20 (CTA-асимметрия), каналы строго lag-1,
 * пробой с ATR-буфером 0.15 и анти-drop-off (граница упала ступенькой — не пробой).
 */
export function donchianPro(candles: Candle[], entryLen = 55, exitLen = 20, robustAtrSeries?: Array<number | null>): DonchianPoint[] {
  const atr = robustAtrSeries ?? atrPro(candles).map((a) => a.robustAtr);
  const highs = candles.map((x) => x.high);
  const lows = candles.map((x) => x.low);
  const entryHighArr = slidingLag1Extreme(highs, entryLen, true);
  const entryLowArr = slidingLag1Extreme(lows, entryLen, false);
  const exitHighArr = slidingLag1Extreme(highs, exitLen, true);
  const exitLowArr = slidingLag1Extreme(lows, exitLen, false);
  const out: DonchianPoint[] = [];
  let prevEntryHigh: number | null = null;
  let prevEntryLow: number | null = null;
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i]!;
    const hi = entryHighArr[i] ?? null;
    const lo = entryLowArr[i] ?? null;
    const exHi = exitHighArr[i] ?? null;
    const exLo = exitLowArr[i] ?? null;
    const hiDropped = prevEntryHigh !== null && hi !== null && hi < prevEntryHigh;
    const loLifted = prevEntryLow !== null && lo !== null && lo > prevEntryLow;
    const atrNow = atr[i] ?? null;
    const mid = hi !== null && lo !== null ? (hi + lo) / 2 : null;
    // Плоский канал (hi−lo ≤ 1e-12) → нейтральные 50, а не NaN; нет канала → null.
    const posPct = hi === null || lo === null
      ? null
      : hi - lo <= 1e-12
        ? 50
        : Math.min(100, Math.max(0, ((c.close - lo) / (hi - lo)) * 100));
    const bullBreak = hi !== null && atrNow !== null && c.close > hi + BREAK_ATR_BUFFER * atrNow && !hiDropped;
    const bearBreak = lo !== null && atrNow !== null && c.close < lo - BREAK_ATR_BUFFER * atrNow && !loLifted;
    out.push({
      date: c.date, entryHigh: hi, entryLow: lo, exitHigh: exHi, exitLow: exLo,
      mid, posPct, bullBreak, bearBreak, isDropOff: hiDropped || loLifted,
    });
    prevEntryHigh = hi;
    prevEntryLow = lo;
  }
  return out;
}

export interface BollingerPoint {
  date: string;
  basis: number | null; upper: number | null; lower: number | null;
  percentB: number | null; bandwidth: number | null; bwRank: number | null;
  isSqueeze: boolean;
}

const MIN_RANK_POINTS = 20;

/** Pro BB (20, 2.0) + Keltner Squeeze (EMA ± 1.5 Robust ATR) + Bandwidth Percentile 120. */
export function bollingerSqueezePro(
  candles: Candle[], len = 20, bbMult = 2.0, kcMult = 1.5, rankWindow = 120, robustAtrSeries?: Array<number | null>,
): BollingerPoint[] {
  const closes = candles.map((c) => c.close);
  const sma = calculateSMA(candles, len);
  const ema = calculateEMA(candles, len);
  const atr = robustAtrSeries ?? atrPro(candles).map((a) => a.robustAtr);
  const raw = candles.map((candle, i) => {
    const basis = sma[i]?.value ?? null;
    const kc = ema[i]?.value ?? null;
    const rAtr = atr[i] ?? null;
    let upper: number | null = null;
    let lower: number | null = null;
    if (basis !== null) {
      const sd = stdevOf(closes.slice(i + 1 - len, i + 1));
      if (sd !== null) { upper = basis + bbMult * sd; lower = basis - bbMult * sd; }
    }
    const isSqueeze = upper !== null && lower !== null && kc !== null && rAtr !== null && upper < kc + kcMult * rAtr && lower > kc - kcMult * rAtr;
    const bandwidth = basis !== null && basis > 0 && upper !== null && lower !== null ? ((upper - lower) / basis) * 100 : null;
    const percentB = upper !== null && lower !== null
      ? (upper > lower ? (candle.close - lower) / (upper - lower) : 0.5)
      : null;
    return { date: candle.date, basis, upper, lower, percentB, bandwidth, bwRank: null as number | null, isSqueeze };
  });
  // Bandwidth Percentile 120: по не-null bandwidth, минимум 20 точек.
  for (let i = 0; i < raw.length; i += 1) {
    const value = raw[i]!.bandwidth;
    if (value === null) continue;
    const window: number[] = [];
    for (let j = i; j >= 0 && window.length <= rankWindow; j -= 1) {
      const bw = raw[j]!.bandwidth;
      if (bw !== null) window.push(bw);
    }
    raw[i]!.bwRank = window.length >= MIN_RANK_POINTS ? percentileMidRank(window, value) : null;
  }
  return raw;
}

/** Population stdev (деление на N, как ta.stdev). */
function stdevOf(values: number[]): number | null {
  const n = values.length;
  if (n === 0) return null;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  return Math.sqrt(values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n);
}

export interface MansfieldRsPoint { date: string; ratio: number; ratioSma: number | null; mansfieldPct: number | null }

/** Pro Mansfield RS: (ratio / SMA(ratio, 50) − 1) × 100 — центр 0, инвариантен к дате старта. */
export function mansfieldRs(asset: Candle[], bench: Candle[], smaPeriod = 50): MansfieldRsPoint[] {
  const benchByDate = new Map(bench.map((b) => [b.date, b.close]));
  const rows: Array<{ date: string; ratio: number }> = [];
  for (const a of asset) {
    const b = benchByDate.get(a.date);
    if (b === undefined || !Number.isFinite(b) || b <= 0) continue;
    rows.push({ date: a.date, ratio: a.close / b });
  }

  const ratios = rows.map((r) => r.ratio);
  const sma = calculateSmaOf(ratios, smaPeriod);
  return rows.map((row, i) => {
    const ratioSma = sma[i] ?? null;
    return {
      date: row.date,
      ratio: row.ratio,
      ratioSma,
      mansfieldPct: ratioSma !== null && ratioSma > 0 ? (row.ratio / ratioSma - 1) * 100 : null,
    };
  });
}

function calculateSmaOf(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = [];
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i]!;
    if (i >= period) sum -= values[i - period]!;
    out.push(i >= period - 1 ? sum / period : null);
  }
  return out;
}

