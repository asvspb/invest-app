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

/** TTL кеша: дневной ряд меняется раз в сутки. Клиент принудительно обновляет
 *  данные при открытии вкладки, поэтому фоновая частота держится низкой —
 *  внешние провайдеры (Yahoo) отвечают 429 на частые запросы. */
/** Глубина истории, которую тянем один раз: хватает и для D, и для W/M/Y. */
const BACKFILL_DAYS = 2000;
/** Перекрытие хвоста: последний бар мог быть не закрыт — переписываем его. */
const TAIL_OVERLAP_DAYS = 3;
const FEED_TTL_MS = 60 * 60 * 1000;
/** Когда хранилище отстаёт от ожидаемого дня — проверяем провайдера чаще. */
const BEHIND_TTL_MS = 20 * 60 * 1000;
/** После неудачи не дёргаем провайдера: внешние источники лимитируют частоту запросов. */
const ERROR_BACKOFF_MS = 15 * 60 * 1000;
/** MOEX публикует дневной бар вечером МСК (16:00 UTC), CME/ICE — ночью (22:30 UTC). */
const MOEX_CLOSE_MINUTES = 16 * 60;
const US_FUTURES_CLOSE_MINUTES = 22 * 60 + 30;
/** Крипта торгуется круглосуточно — выходных у неё нет. */
const CRYPTO_TICKER = "btc.v";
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
  /** Отставание от последнего ожидаемого торгового дня (в торговых днях). */
  lagDays: number;
  /** Момент последней попытки обновления у провайдера. */
  lastFetchedAt: string | null;
}

function metaIsFresh(meta: FeedMeta | null, ttlMs: number): boolean {
  if (!meta) return false;
  const fetched = Date.parse(meta.last_fetched_at);
  if (Number.isNaN(fetched)) return false;
  const age = Date.now() - fetched;
  // После неудачи — откат, иначе каждый запрос клиента снова долбит провайдера.
  if (meta.status === "error") return age < ERROR_BACKOFF_MS;
  return age < ttlMs;
}

/**
 * Последний торговый день, бар за который провайдер уже должен был опубликовать.
 * Часы закрытия разные: MOEX публикует вечером МСК, американские фьючерсы — ночью,
 * крипта торгуется круглосуточно. До закрытия сессии свежим считается предыдущий день.
 */
export function lastExpectedTradeDay(ticker: string, now: Date = new Date()): string {
  const { closeMinutes, weekend } = sessionProfile(ticker);
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (now.getUTCHours() * 60 + now.getUTCMinutes() < closeMinutes) day.setUTCDate(day.getUTCDate() - 1);
  if (weekend) {
    while (day.getUTCDay() === 0 || day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() - 1);
  }
  return day.toISOString().slice(0, 10);
}

/** Часы закрытия сессии (UTC) и признак выходных для каждого рынка. */
function sessionProfile(ticker: string): { closeMinutes: number; weekend: boolean } {
  if (ticker === CRYPTO_TICKER) return { closeMinutes: 0, weekend: false };
  if (isExternalTicker(ticker)) return { closeMinutes: US_FUTURES_CLOSE_MINUTES, weekend: true };
  return { closeMinutes: MOEX_CLOSE_MINUTES, weekend: true };
}

/** Отставание в торговых днях: 0 — данные за последний ожидаемый день. */
export function tradeDayLag(ticker: string, lastTradeDate: string | null, now: Date = new Date()): number {
  if (!lastTradeDate) return 0;
  let lag = 0;
  let cursor = lastTradeDate;
  const expected = lastExpectedTradeDay(ticker, now);
  while (cursor < expected && lag < 30) {
    cursor = new Date(Date.parse(`${cursor}T00:00:00Z`) + MS_PER_DAY).toISOString().slice(0, 10);
    const day = new Date(`${cursor}T00:00:00Z`).getUTCDay();
    if (day === 0 || day === 6) continue;
    lag += 1;
  }
  return lag;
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
  // Хвост с перекрытием: последний бар мог остаться незакрытым — переписываем его.
  const overlap = new Date(Date.parse(`${lastStored}T00:00:00Z`) - TAIL_OVERLAP_DAYS * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
  return overlap < start ? start : overlap;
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
/** Параллельные запросы по одному тикеру делят один сетевой вызов. */
const inFlight = new Map<string, Promise<ChartFeedResult>>();

/**
 * Daily candles for a ticker, refreshed when the cache is stale.
 * Never throws: on provider failure the stored series is served with stale=true.
 */
export function loadChartSeries(
  db: Database.Database,
  ticker: string,
  options: { refresh?: boolean } = {},
): Promise<ChartFeedResult> {
  const key = `${ticker}:${options.refresh ? "force" : "auto"}`;
  const running = inFlight.get(key);
  if (running) return running;
  const promise = loadChartSeriesInner(db, ticker, options);
  inFlight.set(key, promise);
  const release = (): void => { inFlight.delete(key); };
  promise.then(release, release);
  return promise;
}

async function loadChartSeriesInner(
  db: Database.Database,
  ticker: string,
  options: { refresh?: boolean },
): Promise<ChartFeedResult> {
  const meta = readFeedMeta(db, ticker);
  const stored = readDailyCandles(db, ticker);
  const firstTradeDate = readFirstTradeDate(db, ticker);
  const lastTradeDate = readLastTradeDate(db, ticker);
  // История догружается один раз на BACKFILL_DAYS: переключение D → W → M
  // больше не тянет новый запрос. Флаг означает, что провайдер уже отдал всё.
  const historyComplete = meta?.history_complete === 1;
  const cachedCovers = historyComplete || reachesWindow(firstTradeDate, BACKFILL_DAYS);
  // Хранилище отстаёт от ожидаемого дня — провайдер, возможно, уже отдал новый бар.
  const behind = lastTradeDate !== null && lastTradeDate < lastExpectedTradeDay(ticker);
  const ttl = behind ? BEHIND_TTL_MS : FEED_TTL_MS;
  if (!options.refresh && metaIsFresh(meta, ttl) && stored.length > 0 && cachedCovers) {
    // Кеш после неудачной попытки отдаём с признаком «устарело» (в UI не показывается).
    return {
      points: stored,
      cached: true,
      stale: meta?.status === "error",
      source: meta?.source ?? "",
      lagDays: tradeDayLag(ticker, lastTradeDate),
      lastFetchedAt: meta?.last_fetched_at ?? null,
    };
  }
  try {
    const from = nextFetchFrom(firstTradeDate, lastTradeDate, BACKFILL_DAYS);
    const fresh = await fetchFresh(ticker, from);
    // Sort before writing: the provider's row order is not guaranteed, and the
    // last trade date must be derived from the store, not from the response.
    const candles = [...fresh.candles].sort((a, b) => a.date.localeCompare(b.date));
    writeDailyCandles(db, ticker, fresh.source, candles);
    const lastDate = readLastTradeDate(db, ticker) ?? lastTradeDate;
    // Провайдер не отдал ничего старше запрошенного начала — истории больше нет.
    const firstFresh = candles[0]?.date ?? "";
    const exhausted = firstFresh !== "" && firstFresh > from
      && Date.parse(`${firstFresh}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > BACKFILL_GAP_DAYS * MS_PER_DAY;
    writeFeedMeta(db, ticker, fresh.source, lastDate, "ok", new Date().toISOString(), historyComplete || exhausted);
    const merged = readDailyCandles(db, ticker);
    return {
      points: merged,
      cached: false,
      stale: false,
      source: fresh.source,
      lagDays: tradeDayLag(ticker, readLastTradeDate(db, ticker)),
      lastFetchedAt: new Date().toISOString(),
    };
  } catch (error) {
    console.error(`Chart feed ${ticker} failed:`, (error as Error).message);
    writeFeedMeta(db, ticker, meta?.source ?? "unknown", lastTradeDate, "error");
    if (stored.length > 0) {
      return {
        points: stored,
        cached: true,
        stale: true,
        source: meta?.source ?? "",
        lagDays: tradeDayLag(ticker, lastTradeDate),
        lastFetchedAt: meta?.last_fetched_at ?? null,
      };
    }
    throw error;
  }
}

/** Aggregate the daily series into the requested timeframe. */
export function aggregateForTimeframe(points: DailyCandle[], tf: ChartTimeframe): DailyCandle[] {
  return aggregateDailyCandles(points, tf);
}
