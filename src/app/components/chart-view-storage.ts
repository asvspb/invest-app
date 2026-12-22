/**
 * @fileoverview Адаптер localStorage["invest.chart.view.v1"]: read-modify-write
 * merge (без потери вкладок), дебаунс 250 мс, flush на pagehide/visibilitychange,
 * синхронизация storage-событий. Legacy chart-tf мигрируется лениво и не удаляется.
 */

import type { ChartTimeframe } from "@shared/candles-aggregate";
import {
  CHART_VIEW_STORAGE_KEY,
  LEGACY_CHART_TF_KEY,
  MAX_SAVED_TICKERS,
  clearTickerRange,
  getTickerRange,
  parseChartViewState,
  resolveTickerTf,
  setTickerRange,
  setTickerTf,
  trimChartViewState,
  type ChartViewStateMap,
  type TickerTimeRange,
} from "@shared/chart-view-state";

const DEBOUNCE_MS = 250;

let pending: { ticker: string; tf: ChartTimeframe; range: TickerTimeRange } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let listenerDepth = 0;

function safeGet(key: string): string | null {
  try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; }
}

function safeSet(key: string, value: string): void {
  try { globalThis.localStorage?.setItem(key, value); } catch { /* storage disabled */ }
}

/** Свежее чтение из localStorage (read-modify-write поверх соседних вкладок). */
export function readChartViewState(): ChartViewStateMap {
  const raw = safeGet(CHART_VIEW_STORAGE_KEY);
  const legacy = raw === null ? safeGet(LEGACY_CHART_TF_KEY) : null;
  return parseChartViewState(raw, legacy);
}

function writeState(state: ChartViewStateMap): boolean {
  try {
    globalThis.localStorage?.setItem(CHART_VIEW_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (err) {
    const name = (err as { name?: string }).name;
    if (name === "QuotaExceededError") return false;
    console.warn("[chart-view] save failed:", (err as Error).message);
    return true;
  }
}

function commit(updater: (map: ChartViewStateMap) => ChartViewStateMap): void {
  const fresh = readChartViewState();
  const next = updater(fresh);
  if (next === fresh) return;
  if (writeState(next)) return;
  const trimmed = trimChartViewState(next, Math.max(1, Math.floor(MAX_SAVED_TICKERS / 2)));
  if (!writeState(trimmed)) console.warn("[chart-view] quota exceeded after LRU trim");
}

export function getSavedTickerTf(ticker: string): ChartTimeframe {
  return resolveTickerTf(readChartViewState(), ticker);
}

export function getSavedTickerRange(ticker: string, tf: ChartTimeframe): TickerTimeRange | null {
  return getTickerRange(readChartViewState(), ticker, tf);
}

export function saveTickerTf(ticker: string, tf: ChartTimeframe): void {
  commit((map) => setTickerTf(map, ticker, tf, Date.now()));
  safeSet(LEGACY_CHART_TF_KEY, tf);
}

export function flushPendingRange(): void {
  if (timer !== null) { clearTimeout(timer); timer = null; }
  if (!pending) return;
  const snap = pending;
  pending = null;
  commit((map) => setTickerRange(map, snap.ticker, snap.tf, snap.range, Date.now()));
}

export function cancelPendingRange(): void {
  if (timer !== null) { clearTimeout(timer); timer = null; }
  pending = null;
}

export function scheduleTickerRange(ticker: string, tf: ChartTimeframe, range: TickerTimeRange): void {
  if (pending && (pending.ticker !== ticker || pending.tf !== tf)) flushPendingRange();
  pending = { ticker, tf, range };
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(flushPendingRange, DEBOUNCE_MS);
}

/** Сброс сохранённого окна конкретного (ticker, tf); его tf не трогается. */
export function clearSavedRange(ticker: string, tf: ChartTimeframe): void {
  cancelPendingRange();
  commit((map) => clearTickerRange(map, ticker, tf, Date.now()));
}

/* ---------- Глобальные слушатели (pagehide / visibilitychange / storage) ---------- */

function onPageHide(): void { flushPendingRange(); }
function onVisibilityChange(): void {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") flushPendingRange();
}
function onStorage(event: StorageEvent): void {
  if (event.key !== CHART_VIEW_STORAGE_KEY) return;
  // Входящее изменение соседней вкладки не трогает активный график (только кеш чтения).
  parseChartViewState(event.newValue, null);
}

export function attachChartViewStorage(): void {
  if (listenerDepth++ > 0 || typeof window === "undefined") return;
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("storage", onStorage);
  document.addEventListener("visibilitychange", onVisibilityChange);
}

export function detachChartViewStorage(): void {
  if (listenerDepth === 0) return;
  listenerDepth -= 1;
  if (listenerDepth > 0 || typeof window === "undefined") return;
  window.removeEventListener("pagehide", onPageHide);
  window.removeEventListener("storage", onStorage);
  document.removeEventListener("visibilitychange", onVisibilityChange);
}
