/**
 * @fileoverview Chart feed orchestration: incremental load from the SQLite cache
 * (chart_candles_daily) with a TTL check, refresh from the upstream provider,
 * and stale fallback when both the fetch and the provider fail.
 */

import type Database from "better-sqlite3";
import {
  aggregateDailyCandles,
  type ChartTimeframe,
  type DailyCandle,
} from "../src/shared/candles-aggregate";
import {
  fetchExternalDaily,
  isExternalTicker,
} from "./external-candles";
import { fetchMoexDaily, incrementalFrom, isMoexIndexTicker, isTqbrTicker } from "./chart-moex";
import {
  readDailyCandles,
  readFeedMeta,
  readFirstTradeDate,
  readLastTradeDate,
  writeDailyCandles,
  writeFeedMeta,
  type FeedMeta,
} from "./chart-store";

/** Tickers served by MOEX ISS (indices + TQBR shares) — see plan-charts-v2 §1. */
export function isMoexTicker(ticker: string): boolean {
  return isMoexIndexTicker(ticker) || isTqbrTicker(ticker);
}

export function isSupportedTicker(ticker: string): boolean {
  return isExternalTicker(ticker) || isMoexTicker(ticker);
}

const FEED_TTL_MS = 60 * 60 * 1000;
const DEFAULT_HISTORY_DAYS = 550;
const MOEX_SOURCE = "moex_iss";
const MS_PER_DAY = 86_400_000;
/**
 * Tolerance for the backfill check: the first trading candle of a window that
 * starts on a weekend or a holiday falls a few calendar days after the window
 * start. Without this gap every TTL expiry would re-download the whole window.
 */
const BACKFILL_GAP_DAYS = 7;

export interface ChartFeedResult {
  points: DailyCandle[];
  cached: boolean;
  stale: boolean;
  source: string;
}

function metaIsFresh(meta: FeedMeta | null): boolean {
  if (!meta || meta.status !== "ok") return false;
  const fetched = Date.parse(meta.last_fetched_at);
  if (Number.isNaN(fetched)) return false;
  return Date.now() - fetched < FEED_TTL_MS;
}

/**
 * Lower bound of the next fetch: the day after the stored last trade date for
 * an incremental update, or the window start when the cache does not yet cover
 * the requested history.
 *
 * The stored first candle is a trading day, so it usually falls a few calendar
 * days after the window start (weekends, holidays). The gap tolerance keeps a
 * covered window from being re-downloaded in full on every TTL expiry.
 */
/** Start of the requested history window (calendar days back from today). */
function windowStart(historyDays: number): string {
  return new Date(Date.now() - historyDays * MS_PER_DAY).toISOString().slice(0, 10);
}

/** True when the first stored candle reaches the window start (gap tolerance). */
function reachesWindow(firstStored: string | null, historyDays: number): boolean {
  if (!firstStored) return false;
  const gapStart = new Date(Date.parse(`${windowStart(historyDays)}T00:00:00Z`) + BACKFILL_GAP_DAYS * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
  return firstStored <= gapStart;
}

export function nextFetchFrom(
  firstStored: string | null,
  lastStored: string | null,
  historyDays: number,
): string {
  const start = windowStart(historyDays);
  if (!lastStored) return start;
  // The cache does not reach far enough back → backfill from the window start.
  if (!reachesWindow(firstStored, historyDays)) return start;
  return incrementalFrom(lastStored, historyDays);
}

async function fetchFresh(
  ticker: string,
  from: string,
): Promise<{ candles: DailyCandle[]; source: string }> {
  if (isExternalTicker(ticker)) {
    const result = await fetchExternalDaily(ticker, from);
    return { candles: result.candles, source: result.source };
  }
  const candles = await fetchMoexDaily(ticker, from);
  return { candles, source: MOEX_SOURCE };
}

/**
 * Daily candles for a ticker, refreshed when the cache is stale.
 * Never throws: on provider failure the stored series is served with stale=true.
 */
export async function loadChartSeries(
  db: Database.Database,
  ticker: string,
  options: { refresh?: boolean; historyDays?: number } = {},
): Promise<ChartFeedResult> {
  // The cache accumulates history: a request for a longer window is served
  // from it only once the stored series reaches that window.
  const historyDays = Math.max(options.historyDays ?? DEFAULT_HISTORY_DAYS, DEFAULT_HISTORY_DAYS);
  const meta = readFeedMeta(db, ticker);
  const stored = readDailyCandles(db, ticker);
  const firstTradeDate = readFirstTradeDate(db, ticker);
  const cachedCovers = reachesWindow(firstTradeDate, historyDays);
  if (!options.refresh && metaIsFresh(meta) && stored.length > 0 && cachedCovers) {
    return { points: stored, cached: true, stale: false, source: meta?.source ?? "" };
  }
  const lastTradeDate = readLastTradeDate(db, ticker);
  try {
    const from = nextFetchFrom(firstTradeDate, lastTradeDate, historyDays);
    const fresh = await fetchFresh(ticker, from);
    // Sort before writing: the provider's row order is not guaranteed, and the
    // last trade date must be derived from the store, not from the response.
    const candles = [...fresh.candles].sort((a, b) => a.date.localeCompare(b.date));
    writeDailyCandles(db, ticker, fresh.source, candles);
    const lastDate = readLastTradeDate(db, ticker) ?? lastTradeDate;
    writeFeedMeta(db, ticker, fresh.source, lastDate, "ok");
    const merged = readDailyCandles(db, ticker);
    return { points: merged, cached: false, stale: false, source: fresh.source };
  } catch (error) {
    console.error(`Chart feed ${ticker} failed:`, (error as Error).message);
    writeFeedMeta(db, ticker, meta?.source ?? "unknown", lastTradeDate, "error");
    if (stored.length > 0) {
      return { points: stored, cached: true, stale: true, source: meta?.source ?? "" };
    }
    throw error;
  }
}

/** Aggregate the daily series into the requested timeframe. */
export function aggregateForTimeframe(points: DailyCandle[], tf: ChartTimeframe): DailyCandle[] {
  return aggregateDailyCandles(points, tf);
}
