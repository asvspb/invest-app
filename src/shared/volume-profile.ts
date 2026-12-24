/**
 * @fileoverview Ядро Volume Profile: распределение OHLCV-объёма по корзинам цены,
 * POC/Value Area, сессии SVP, срезы по датам. Чистые функции без DOM и I/O.
 */

import {
  VP_DEFAULT_ROW_COUNT, VP_MAX_BINS, VP_MAX_ROW_COUNT, VP_MAX_VA_PCT, VP_MIN_VA_PCT,
} from "./volume-profile-types";
import type { VpBin, VpCandle, VpConfig, VpResult } from "./volume-profile-types";

export {
  computeSessionProfiles, getSessionKey, sliceCandlesByDateRange, splitSessionRanges, vpBucketEndDate,
} from "./volume-profile-sessions";

const PRICE_EPS = 1e-12;
const MIN_ROWS = 1;
const DEFAULT_VA_PCT = 70;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

interface NormalizedBar {
  date: string;
  open: number;
  close: number;
  lo: number;
  hi: number;
  vol: number;
}

/** Валидирует и нормализует бары: отбрасывает NaN, выравнивает [low, high]. */
function normalizeBars(candles: readonly VpCandle[]): NormalizedBar[] {
  const out: NormalizedBar[] = [];
  for (const c of candles) {
    if (!isFiniteNumber(c.open) || !isFiniteNumber(c.high) || !isFiniteNumber(c.low) || !isFiniteNumber(c.close)) continue;
    const lo = Math.min(c.low, c.high);
    const hi = Math.max(c.low, c.high);
    const vol = isFiniteNumber(c.volume) && c.volume > 0 ? c.volume : 0;
    out.push({ date: c.date, open: c.open, close: c.close, lo, hi, vol });
  }
  return out;
}

function emptyResult(reason: "empty" | "zero_volume", bars: NormalizedBar[], priceMin = 0, priceMax = 0): VpResult {
  return {
    status: "no_volume", reason, fromDate: bars[0]?.date ?? null, toDate: bars.at(-1)?.date ?? null,
    barCount: bars.length, volumeBarCount: 0, priceMin, priceMax, effectiveStep: 0, stepCoalesced: false,
    totalVolume: 0, maxBinVolume: 0, maxAbsDelta: 0,
    pocIndex: null, poc: null, valIndex: null, val: null, vahIndex: null, vah: null,
    vaVolume: 0, vaShare: 0, bins: [],
  };
}

interface Grid {
  minP: number;
  count: number;
  step: number;
  coalesced: boolean;
}

/** Сетка цен: строки (rowCount) или тики с авто-коалесценцией до MAX_VP_BINS. */
function buildGrid(rawMin: number, rawMax: number, binning: VpConfig["binning"]): Grid {
  if (binning.mode === "ticks") {
    const tick = isFiniteNumber(binning.tickSize) && binning.tickSize > 0 ? binning.tickSize : 1;
    const minP = Math.floor(rawMin / tick) * tick;
    const maxP = Math.ceil(rawMax / tick) * tick;
    const rawCount = Math.max(1, Math.round((maxP - minP) / tick));
    if (rawCount > VP_MAX_BINS) {
      const factor = Math.ceil(rawCount / VP_MAX_BINS);
      const step = tick * factor;
      return { minP, count: Math.max(1, Math.ceil((maxP - minP) / step)), step, coalesced: true };
    }
    return { minP, count: rawCount, step: tick, coalesced: false };
  }
  const rawRows = isFiniteNumber(binning.rowCount) ? Math.round(binning.rowCount) : VP_DEFAULT_ROW_COUNT;
  const rows = clamp(rawRows, MIN_ROWS, VP_MAX_ROW_COUNT);
  return { minP: rawMin, count: rows, step: (rawMax - rawMin) / rows, coalesced: false };
}

/** Доля объёма бара в направлении роста (0..1) по polarity / CLV. */
function upFraction(bar: NormalizedBar, prevClose: number | undefined, mode: VpConfig["deltaMode"]): number {
  if (mode === "clv" && bar.hi > bar.lo) return clamp((bar.close - bar.lo) / (bar.hi - bar.lo), 0, 1);
  if (bar.close > bar.open) return 1;
  if (bar.close < bar.open) return 0;
  if (prevClose !== undefined) {
    if (bar.close > prevClose) return 1;
    if (bar.close < prevClose) return 0;
  }
  return 0.5;
}

/** Интегральная функция треугольного распределения на [L, H] с модой m. */
export function triCdf(p: number, low: number, high: number, mode: number): number {
  if (p <= low) return 0;
  if (p >= high) return 1;
  const width = high - low;
  if (p <= mode) {
    const left = mode - low;
    if (left <= PRICE_EPS) return 0;
    return ((p - low) * (p - low)) / (width * left);
  }
  const right = high - mode;
  if (right <= PRICE_EPS) return 1;
  return 1 - ((high - p) * (high - p)) / (width * right);
}

/** Раскладывает объём одного бара по задетым корзинам (сохранение массы ∑w ≡ 1). */
function distributeBar(
  bar: NormalizedBar, prevClose: number | undefined, config: VpConfig,
  grid: Grid, up: Float64Array, dn: Float64Array,
): void {
  const { lo, hi } = bar;
  const { minP, step, count } = grid;
  const frac = upFraction(bar, prevClose, config.deltaMode);
  if (bar.vol <= 0) return;
  if (count === 1 || hi - lo <= PRICE_EPS) {
    const k = step > 0 ? clamp(Math.floor((lo - minP) / step), 0, count - 1) : 0;
    up[k] = (up[k] ?? 0) + bar.vol * frac;
    dn[k] = (dn[k] ?? 0) + bar.vol * (1 - frac);
    return;
  }
  const kStart = clamp(Math.floor((lo - minP) / step), 0, count - 1);
  const kEnd = clamp(Math.floor((hi - minP) / step), 0, count - 1);
  const mode = clamp((hi + lo + bar.close) / 3, lo, hi);
  for (let k = kStart; k <= kEnd; k += 1) {
    const binLow = minP + k * step;
    const binHigh = minP + (k + 1) * step;
    const segLo = Math.max(lo, binLow);
    const segHi = Math.min(hi, binHigh);
    if (segHi <= segLo) continue;
    const w = config.distribution === "triangular"
      ? triCdf(segHi, lo, hi, mode) - triCdf(segLo, lo, hi, mode)
      : (segHi - segLo) / (hi - lo);
    if (w <= 0) continue;
    const part = bar.vol * w;
    up[k] = (up[k] ?? 0) + part * frac;
    dn[k] = (dn[k] ?? 0) + part * (1 - frac);
  }
}

/** POC: максимум totalVol; при равенстве — ближе к середине диапазона, затем меньший индекс. */
function findPoc(total: Float64Array, count: number, minP: number, step: number): number {
  const center = minP + (count * step) / 2;
  let best = 0;
  let bestVol = -1;
  for (let k = 0; k < count; k += 1) {
    const vol = total[k] ?? 0;
    if (vol > bestVol + PRICE_EPS) { best = k; bestVol = vol; continue; }
    if (Math.abs(vol - bestVol) > PRICE_EPS) continue;
    const midBest = minP + (best + 0.5) * step;
    const midK = minP + (k + 0.5) * step;
    if (Math.abs(midK - center) < Math.abs(midBest - center) - PRICE_EPS) best = k;
  }
  return best;
}

/** Value Area: расширение от POC в сторону большей соседней корзины до target. */
function expandValueArea(total: Float64Array, count: number, pocIndex: number, target: number): { lo: number; hi: number; vol: number } {
  let lo = pocIndex;
  let hi = pocIndex;
  let acc = total[pocIndex] ?? 0;
  const center = (count - 1) / 2;
  while (acc < target && (lo > 0 || hi < count - 1)) {
    const upVol = hi < count - 1 ? (total[hi + 1] ?? 0) : -1;
    const dnVol = lo > 0 ? (total[lo - 1] ?? 0) : -1;
    let takeUp: boolean;
    if (upVol > dnVol + PRICE_EPS) takeUp = true;
    else if (dnVol > upVol + PRICE_EPS) takeUp = false;
    else if (hi >= count - 1) takeUp = false;
    else if (lo <= 0) takeUp = true;
    else {
      const dUp = Math.abs(hi + 1 - center);
      const dDn = Math.abs(lo - 1 - center);
      takeUp = dUp <= dDn + PRICE_EPS;
    }
    if (takeUp) { hi += 1; acc += total[hi] ?? 0; } else { lo -= 1; acc += total[lo] ?? 0; }
  }
  return { lo, hi, vol: acc };
}

/** Полный расчёт профиля объёма по набору баров. */
export function computeVolumeProfile(candles: readonly VpCandle[], config: VpConfig): VpResult {
  const bars = normalizeBars(candles);
  if (bars.length === 0) return emptyResult("empty", bars);
  const totalVolume = bars.reduce((sum, b) => sum + b.vol, 0);
  if (!(totalVolume > 0)) return emptyResult("zero_volume", bars);
  let rawMin = Infinity;
  let rawMax = -Infinity;
  for (const b of bars) {
    if (b.lo < rawMin) rawMin = b.lo;
    if (b.hi > rawMax) rawMax = b.hi;
  }
  const vaPct = clamp(isFiniteNumber(config.valueAreaPct) ? config.valueAreaPct : DEFAULT_VA_PCT, VP_MIN_VA_PCT, VP_MAX_VA_PCT);
  const flat = rawMax - rawMin <= PRICE_EPS;
  const grid: Grid = flat
    ? { minP: rawMin, count: 1, step: 0, coalesced: false }
    : buildGrid(rawMin, rawMax, config.binning);
  const up = new Float64Array(grid.count);
  const dn = new Float64Array(grid.count);
  let prevClose: number | undefined;
  for (const bar of bars) {
    distributeBar(bar, prevClose, config, grid, up, dn);
    prevClose = bar.close;
  }
  const total = new Float64Array(grid.count);
  let maxBinVolume = 0;
  let maxAbsDelta = 0;
  for (let k = 0; k < grid.count; k += 1) {
    const t = (up[k] ?? 0) + (dn[k] ?? 0);
    total[k] = t;
    if (t > maxBinVolume) maxBinVolume = t;
    const d = Math.abs((up[k] ?? 0) - (dn[k] ?? 0));
    if (d > maxAbsDelta) maxAbsDelta = d;
  }
  const pocIndex = flat ? 0 : findPoc(total, grid.count, grid.minP, grid.step);
  const { lo: vaLo, hi: vaHi, vol: vaVolume } = flat
    ? { lo: 0, hi: 0, vol: total[0] ?? 0 }
    : expandValueArea(total, grid.count, pocIndex, totalVolume * (vaPct / 100));
  const bins: VpBin[] = [];
  for (let k = 0; k < grid.count; k += 1) {
    const priceLow = flat ? rawMin : grid.minP + k * grid.step;
    const priceHigh = flat ? rawMax : grid.minP + (k + 1) * grid.step;
    const upVol = up[k] ?? 0;
    const downVol = dn[k] ?? 0;
    bins.push({
      index: k, priceLow, priceHigh, priceMid: (priceLow + priceHigh) / 2,
      totalVol: total[k] ?? 0, upVol, downVol, delta: upVol - downVol, inValueArea: k >= vaLo && k <= vaHi,
    });
  }
  const pocPrice = bins[pocIndex]?.priceMid ?? rawMin;
  return {
    status: "ok",
    fromDate: bars[0]!.date, toDate: bars[bars.length - 1]!.date, barCount: bars.length,
    volumeBarCount: bars.reduce((n, b) => n + (b.vol > 0 ? 1 : 0), 0),
    priceMin: rawMin, priceMax: rawMax,
    effectiveStep: flat ? 0 : grid.step, stepCoalesced: grid.coalesced,
    totalVolume, maxBinVolume, maxAbsDelta,
    pocIndex, poc: flat ? rawMin : pocPrice,
    valIndex: vaLo, val: flat ? rawMin : bins[vaLo]?.priceLow ?? rawMin,
    vahIndex: vaHi, vah: flat ? rawMin : bins[vaHi]?.priceHigh ?? rawMax,
    vaVolume, vaShare: vaVolume / totalVolume, bins,
  };
}

