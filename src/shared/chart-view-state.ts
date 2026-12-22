/**
 * @fileoverview Чистая схема сохранённого вида «Графика»: таймфрейм по тикерам
 * и видимое окно (якорные даты + смещения в барах). Без DOM/Vue/LWC.
 */

import type { ChartTimeframe } from "@shared/candles-aggregate";

export const CHART_VIEW_STORAGE_KEY = "invest.chart.view.v1";
export const LEGACY_CHART_TF_KEY = "chart-tf";
export const DEFAULT_TIMEFRAME: ChartTimeframe = "D";
export const MAX_SAVED_TICKERS = 80;
export const MAX_TICKER_KEY_LEN = 32;
export const MAX_PAD_BARS = 5000;
export const MIN_VISIBLE_BARS = 2;
export const VALID_TIMEFRAMES: readonly ChartTimeframe[] = ["D", "W", "M", "Y"];

export interface TickerTimeRange {
  from: string;
  to: string;
  /** Смещение в барах от якорной даты from (округлено до 0.01, clamp ±MAX_PAD_BARS). */
  fromOffset?: number;
  /** Смещение от to — сохраняет правый отступ 25% и futureAxis. */
  toOffset?: number;
}
export interface TickerViewState { tf?: ChartTimeframe; ranges: Partial<Record<ChartTimeframe, TickerTimeRange>>; updatedAt: number; }
export interface ChartViewStateMap { version: 1; defaultTf: ChartTimeframe; byTicker: Record<string, TickerViewState>; }

const FORBIDDEN_KEYS = new Set(["__PROTO__", "CONSTRUCTOR", "PROTOTYPE"]);
const TIMEFRAME_SET = new Set<string>(VALID_TIMEFRAMES);
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isTimeframe = (v: unknown): v is ChartTimeframe => typeof v === "string" && TIMEFRAME_SET.has(v);

/** Ключ тикера: trim+UPPER, длина 1..32, без опасных ключей прототипа. */
export function normalizeTickerKey(raw: string): string | null {
  const key = raw.trim().toUpperCase();
  if (key.length < 1 || key.length > MAX_TICKER_KEY_LEN) return null;
  return FORBIDDEN_KEYS.has(key) ? null : key;
}
export function isValidIsoDate(value: string): boolean {
  const m = ISO_DATE_RE.exec(value);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}
function sanitizeOffset(raw: unknown): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return undefined;
  const clamped = Math.max(-MAX_PAD_BARS, Math.min(MAX_PAD_BARS, raw));
  const rounded = Number(clamped.toFixed(2));
  return rounded === 0 ? undefined : rounded;
}
function parseRange(raw: unknown): TickerTimeRange | null {
  if (!isRecord(raw) || typeof raw.from !== "string" || typeof raw.to !== "string") return null;
  if (!isValidIsoDate(raw.from) || !isValidIsoDate(raw.to) || raw.from > raw.to) return null;
  const range: TickerTimeRange = { from: raw.from, to: raw.to };
  const fromOffset = sanitizeOffset(raw.fromOffset);
  const toOffset = sanitizeOffset(raw.toOffset);
  if (fromOffset !== undefined) range.fromOffset = fromOffset;
  if (toOffset !== undefined) range.toOffset = toOffset;
  return range;
}
function parseRanges(raw: unknown): Partial<Record<ChartTimeframe, TickerTimeRange>> {
  const ranges: Partial<Record<ChartTimeframe, TickerTimeRange>> = {};
  if (!isRecord(raw)) return ranges;
  for (const tf of VALID_TIMEFRAMES) {
    const range = parseRange(raw[tf]);
    if (range) ranges[tf] = range;
  }
  return ranges;
}

/** LRU-обрезка по updatedAt (экспортируется для storage-recovery по квоте). */
export function trimChartViewState(map: ChartViewStateMap, limit = MAX_SAVED_TICKERS): ChartViewStateMap {
  const keys = Object.keys(map.byTicker);
  if (keys.length <= limit) return map;
  const keep = keys.sort((a, b) => map.byTicker[b]!.updatedAt - map.byTicker[a]!.updatedAt).slice(0, limit);
  const byTicker: Record<string, TickerViewState> = {};
  for (const key of keep) byTicker[key] = map.byTicker[key]!;
  return { ...map, byTicker };
}

/** Строгий allowlist-парсер; повреждённые/чужие данные превращаются в пустую схему. */
export function parseChartViewState(raw: string | null, legacyTfRaw?: string | null): ChartViewStateMap {
  const migratedTf: ChartTimeframe = isTimeframe(legacyTfRaw) ? legacyTfRaw : DEFAULT_TIMEFRAME;
  const fresh = (): ChartViewStateMap => ({
    version: 1,
    defaultTf: raw === null ? migratedTf : DEFAULT_TIMEFRAME,
    byTicker: {},
  });
  if (raw === null) return fresh();
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return fresh(); }
  if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.byTicker)) return fresh();
  const defaultTf: ChartTimeframe = isTimeframe(parsed.defaultTf) ? parsed.defaultTf : DEFAULT_TIMEFRAME;
  const byTicker: Record<string, TickerViewState> = {};
  for (const [rawKey, rawEntry] of Object.entries(parsed.byTicker)) {
    const key = normalizeTickerKey(rawKey);
    if (!key || !isRecord(rawEntry)) continue;
    const entry: TickerViewState = {
      ranges: parseRanges(rawEntry.ranges),
      updatedAt: typeof rawEntry.updatedAt === "number" && Number.isFinite(rawEntry.updatedAt) ? rawEntry.updatedAt : 0,
    };
    if (isTimeframe(rawEntry.tf)) entry.tf = rawEntry.tf;
    byTicker[key] = entry;
  }
  return trimChartViewState({ version: 1, defaultTf, byTicker }, MAX_SAVED_TICKERS);
}

/** ТФ тикера: его собственный выбор, иначе общий defaultTf. */
export function resolveTickerTf(map: ChartViewStateMap, ticker: string): ChartTimeframe {
  const key = normalizeTickerKey(ticker);
  return (key ? map.byTicker[key]?.tf : undefined) ?? map.defaultTf;
}
export function getTickerRange(map: ChartViewStateMap, ticker: string, tf: ChartTimeframe): TickerTimeRange | null {
  const key = normalizeTickerKey(ticker);
  const range = key ? map.byTicker[key]?.ranges[tf] : undefined;
  return range ? { ...range } : null;
}
export function isSameTimeRange(a: TickerTimeRange | null | undefined, b: TickerTimeRange | null | undefined): boolean {
  if (!a || !b) return false;
  return a.from === b.from && a.to === b.to
    && (a.fromOffset ?? 0) === (b.fromOffset ?? 0)
    && (a.toOffset ?? 0) === (b.toOffset ?? 0);
}
function withEntry(map: ChartViewStateMap, key: string, entry: TickerViewState): ChartViewStateMap {
  return trimChartViewState({ ...map, byTicker: { ...map.byTicker, [key]: entry } }, MAX_SAVED_TICKERS);
}
export function setTickerTf(map: ChartViewStateMap, ticker: string, tf: ChartTimeframe, now: number): ChartViewStateMap {
  const key = normalizeTickerKey(ticker);
  if (!key) return map;
  const prev = map.byTicker[key];
  const entry: TickerViewState = { ...(prev ?? {}), tf, ranges: prev?.ranges ?? {}, updatedAt: now };
  return withEntry({ ...map, defaultTf: tf }, key, entry);
}
export function setTickerRange(
  map: ChartViewStateMap, ticker: string, tf: ChartTimeframe, range: TickerTimeRange, now: number,
): ChartViewStateMap {
  const key = normalizeTickerKey(ticker);
  if (!key) return map;
  const prev = map.byTicker[key];
  if (prev && isSameTimeRange(prev.ranges[tf], range)) return map;
  const ranges: Partial<Record<ChartTimeframe, TickerTimeRange>> = { ...(prev?.ranges ?? {}), [tf]: range };
  return withEntry(map, key, { ...(prev ?? {}), ranges, updatedAt: now });
}
export function clearTickerRange(
  map: ChartViewStateMap, ticker: string, tf: ChartTimeframe, now: number,
): ChartViewStateMap {
  const key = normalizeTickerKey(ticker);
  if (!key) return map;
  const prev = map.byTicker[key];
  if (!prev || !(tf in prev.ranges)) return map;
  const ranges: Partial<Record<ChartTimeframe, TickerTimeRange>> = { ...prev.ranges };
  delete ranges[tf];
  const byTicker = { ...map.byTicker };
  if (!prev.tf && Object.keys(ranges).length === 0) delete byTicker[key];
  else byTicker[key] = { ...prev, ranges, updatedAt: now };
  return { ...map, byTicker };
}
