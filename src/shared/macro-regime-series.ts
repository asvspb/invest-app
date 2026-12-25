/**
 * @fileoverview Исторический дневной ряд макро-режима (Этап M4). 0 Look-Ahead Bias:
 * ряды ЦБ РФ и внешняя нефть (cb.f) — строго-предшествующий as-of (`obsDate < date`);
 * ряды закрытия MOEX (RUSFAR exact match на d, breadth) известны на close[i],
 * исполнение в runProBacktest — на open[i+1]. Чистый модуль: без DOM/SQLite/сети.
 */

import { MIN_BREADTH_CONSTITUENTS } from "./market-breadth";
import type { ChartTf } from "./chart-backtest-types";

export type MacroRegimeLevel = "calm" | "elevated" | "acute_stress";

export interface MacroRegimeFlags {
  zcycInverted: boolean; liquidityStress: boolean; brentRubShock: boolean; breadthCollapse: boolean;
}

export interface MacroRegimePoint {
  date: string; regime: MacroRegimeLevel; flags: MacroRegimeFlags; activeFlagsCount: number;
}

export interface MacroRegimeSeriesResponse {
  asOf: string; points: MacroRegimePoint[]; breadthLoadedTickers: number;
  totalBreadthTickers: number; survivorshipBiasNote: string;
}

export const SURVIVORSHIP_BIAS_NOTE =
  "Корзина фиксированная (25 бумаг TQBR, срез 2026-12-14): выжившие компании — результат содержит survivorship bias и не воспроизводит ретроспективную вселенную рынка.";

export const MAX_LAG_DAYS = 14; // макс. лаг справочных рядов ЦБ/нефти, кал. дней
export const ZCYC_INVERSION_THRESHOLD_PP = -0.5; // инверсия КБД 10Y−2Y, п.п.
export const LIQUIDITY_MEDIAN_WINDOW = 3; // окно медианы спреда RUSFAR−KEYRATE
export const LIQUIDITY_THRESHOLD_PP = 0.3; // порог медианы спреда, п.п.
export const BRENT_RUB_WINDOW = 252; // rolling backward окно BRENT_RUB
export const BRENT_RUB_MIN_WINDOW = 60; // минимум точек окна, ниже — false
export const BRENT_RUB_PERCENTILE = 0.1; // перцентиль окна BRENT_RUB
export const BREADTH_COLLAPSE_PCT = 25; // порог ширины рынка, % над SMA50
const MS_PER_DAY = 86_400_000;

export interface RegimeInputSeries {
  date: string; close: number;
}

export interface RegimeBreadthInput {
  date: string; pctAboveSma50: number | null; sma50Eligible: number;
}

export interface MacroRegimeSeriesInputs {
  /** Мастер-ось: торговые даты IMOEX (возрастание, без дублей), полная история. */
  imoex: readonly RegimeInputSeries[];
  keyRate: readonly RegimeInputSeries[]; ru02y: readonly RegimeInputSeries[];
  ru10y: readonly RegimeInputSeries[];
  /** Закрытие MOEX: известен на close[i] — exact match на дату оси. */
  rusfar: readonly RegimeInputSeries[];
  /** Внешняя нефть cb.f (закрывается после сессии MOEX). */
  brent: readonly RegimeInputSeries[];
  usdrub: readonly RegimeInputSeries[];
  /** Точки ширины рынка (exact match по оси; известны на close[i]). */
  breadth: readonly RegimeBreadthInput[];
}


interface PriorLookup { // отсортированный по дате ряд для бинарного as-of поиска
  dates: string[];
  closes: number[];
}

function buildPriorLookup(series: readonly RegimeInputSeries[]): PriorLookup {
  const rows = series.filter((p) => Number.isFinite(p.close))
    .map((p) => ({ date: p.date, close: p.close }))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { dates: rows.map((r) => r.date), closes: rows.map((r) => r.close) };
}

function priorIndex(lookup: PriorLookup, date: string): number { // правая граница: dates[idx] < date(lookup: PriorLookup, date: string): number {
  let lo = 0;
  let hi = lookup.dates.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((lookup.dates[mid] ?? "") < date) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

// Строго-предшествующий as-of: последнее значение с `obsDate < date` и лагом <= maxLagDays
// календарных дней; значение самой даты `date` не читается никогда. Бинарный поиск O(log n).
export function strictlyPriorAsOf(
  series: readonly RegimeInputSeries[], date: string, maxLagDays: number = MAX_LAG_DAYS,
): number | null {
  return priorAt(buildPriorLookup(series), date, maxLagDays);
}

function priorAt(lookup: PriorLookup, date: string, maxLagDays: number): number | null {
  const dateMs = Date.parse(`${date}T00:00:00Z`);
  const idx = Number.isNaN(dateMs) ? -1 : priorIndex(lookup, date);
  if (idx < 0) return null;
  const obsMs = Date.parse(`${lookup.dates[idx]}T00:00:00Z`);
  if (Number.isNaN(obsMs)) return null;
  return Math.round((dateMs - obsMs) / MS_PER_DAY) > maxLagDays ? null : lookup.closes[idx] ?? null;
}

function median3(values: readonly number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length % 2 === 1 ? sorted[1] ?? null : null;
}

function quantileSorted(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0]!;
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * frac;
}

function classifyRegime(flags: MacroRegimeFlags, activeFlagsCount: number): MacroRegimeLevel {
  if (flags.breadthCollapse || activeFlagsCount >= 2) return "acute_stress";
  return activeFlagsCount === 1 ? "elevated" : "calm";
}


// Спред ликвидности на d: RUSFAR — close[i] MOEX (exact match); KEYRATE — строгий as-of ЦБ. Медиана 3.
function buildSpreadValues(
  axis: readonly string[], rusfarByDate: ReadonlyMap<string, number>, keyRate: PriorLookup,
): Array<number | null> {
  return axis.map((date) => {
    const rusfar = rusfarByDate.get(date);
    const keyRateAt = priorAt(keyRate, date, MAX_LAG_DAYS);
    return rusfar !== undefined && keyRateAt !== null ? rusfar - keyRateAt : null;
  });
}

function buildBrentRubValues(axis: readonly string[], brent: PriorLookup, usdrub: PriorLookup): Array<number | null> {
  return axis.map((date) => {
    const b = priorAt(brent, date, MAX_LAG_DAYS);
    const u = priorAt(usdrub, date, MAX_LAG_DAYS);
    return b !== null && u !== null ? b * u : null;
  });
}

function buildMacroRegimeFlags(
  i: number, spreads: readonly (number | null)[], brentRub: readonly (number | null)[],
  ru10: number | null, ru02: number | null, breadthAt: RegimeBreadthInput | undefined,
): MacroRegimeFlags {
  const zcycInverted = ru10 !== null && ru02 !== null && ru10 - ru02 < ZCYC_INVERSION_THRESHOLD_PP;
  const spreadWindow: number[] = [];
  for (let k = i; k >= 0 && spreadWindow.length < LIQUIDITY_MEDIAN_WINDOW; k -= 1) {
    const value = spreads[k];
    if (value !== null && value !== undefined) spreadWindow.push(value);
  }
  const spreadMedian = median3(spreadWindow);
  const liquidityStress = spreadWindow.length >= LIQUIDITY_MEDIAN_WINDOW
    && spreadMedian !== null && spreadMedian > LIQUIDITY_THRESHOLD_PP;
  const value = brentRub[i];
  const window: number[] = [];
  for (let k = i - 1; k >= 0 && window.length < BRENT_RUB_WINDOW; k -= 1) {
    const prev = brentRub[k];
    if (prev !== null && prev !== undefined) window.push(prev);
  }
  const p10 = window.length >= BRENT_RUB_MIN_WINDOW ? quantileSorted([...window].sort((a, b) => a - b), BRENT_RUB_PERCENTILE) : null;
  const brentRubShock = value !== null && value !== undefined && p10 !== null && value < p10;
  const breadthCollapse = breadthAt !== undefined
    && breadthAt.pctAboveSma50 !== null
    && breadthAt.sma50Eligible >= MIN_BREADTH_CONSTITUENTS
    && breadthAt.pctAboveSma50 < BREADTH_COLLAPSE_PCT;
  return { zcycInverted, liquidityStress, brentRubShock, breadthCollapse };
}

// Ряд по полной оси IMOEX; флаги — прозрачные пороги без обучения. breadthCollapse
// виден только в 252-точечной истории ширины (history[-252:]); ранее — false.
export function computeMacroRegimeSeries(inputs: MacroRegimeSeriesInputs): MacroRegimePoint[] {
  const axis = [...new Set(inputs.imoex.filter((p) => Number.isFinite(p.close)).map((p) => p.date))]
    .sort((a, b) => a.localeCompare(b));
  const breadthByDate = new Map(inputs.breadth.map((b) => [b.date, b]));
  const rusfarByDate = new Map(
    inputs.rusfar.filter((p) => Number.isFinite(p.close)).map((p) => [p.date, p.close]),
  );
  const keyRate = buildPriorLookup(inputs.keyRate);
  const brent = buildPriorLookup(inputs.brent);
  const usdrub = buildPriorLookup(inputs.usdrub);
  const spreads = buildSpreadValues(axis, rusfarByDate, keyRate);
  const brentRub = buildBrentRubValues(axis, brent, usdrub);
  const ru10 = buildPriorLookup(inputs.ru10y);
  const ru02 = buildPriorLookup(inputs.ru02y);
  const points: MacroRegimePoint[] = [];
  for (let i = 0; i < axis.length; i += 1) {
    const date = axis[i]!;
    const flags = buildMacroRegimeFlags(
      i, spreads, brentRub, priorAt(ru10, date, MAX_LAG_DAYS), priorAt(ru02, date, MAX_LAG_DAYS), breadthByDate.get(date),
    );
    const activeFlagsCount = Number(flags.zcycInverted) + Number(flags.liquidityStress)
      + Number(flags.brentRubShock) + Number(flags.breadthCollapse);
    points.push({ date, regime: classifyRegime(flags, activeFlagsCount), flags, activeFlagsCount });
  }
  return points;
}

export function buildMacroRegimeIndex(points: readonly MacroRegimePoint[]): ReadonlyMap<string, MacroRegimePoint> {
  return new Map(points.map((p) => [p.date, p]));
}

const LOOKUP_AS_OF_DAYS: Partial<Record<ChartTf, number>> = { W: 7 }; // as-of режима, кал. дней

// Поиск режима на дату закрытия бара: D — exact match, W — as-of ≤ 7 кал. дней.
export function lookupMacroRegime(
  index: ReadonlyMap<string, MacroRegimePoint>, date: string, tf: ChartTf = "D",
): MacroRegimePoint | undefined {
  const exact = index.get(date);
  if (exact !== undefined || tf !== "W") return exact;
  const dateMs = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(dateMs)) return undefined;
  for (let back = 1; back <= LOOKUP_AS_OF_DAYS.W!; back += 1) {
    const prior = index.get(new Date(dateMs - back * MS_PER_DAY).toISOString().slice(0, 10));
    if (prior !== undefined) return prior;
  }
  return undefined;
}
