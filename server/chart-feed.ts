/**
 * @fileoverview Chart feed orchestration: incremental load from the SQLite cache
 * (chart_candles_daily) with a TTL check, refresh from the upstream provider,
 * and stale fallback when both the fetch and the provider fail.
 */

import type Database from "better-sqlite3";
import { fetchTvDaily } from "./tv-candles";
import {
  aggregateDailyCandles,
  type ChartSeriesKind,
  type ChartTimeframe,
  type ChartUnit,
  type DailyCandle,
} from "../src/shared/candles-aggregate";
import { fetchExternalByProvider, fetchExternalDaily, isExternalTicker } from "./external-candles";
import { fetchMoexDaily, incrementalFrom, isMoexFxTicker, isMoexIndexTicker, isTqbrTicker, MOEX_INDEX_HISTORY_START } from "./chart-moex";
import {
  CBR_FX_SOURCE,
  CBR_ZCYC_BACKFILL_DAYS,
  fetchCbrFxDaily,
  fetchCbrZcycForFeed,
  isCbrChartTicker,
  isCbrFxTicker,
  isCbrZcycTicker,
} from "./chart-cbr";
import { seriesMetaFor } from "./chart-series-meta";
import { lastExpectedTradeDay, tradeDayLag } from "./chart-session";

// Сессии и отставание живут в chart-session (лимит 300 строк на файл),
// но экспортируются и отсюда — импорт не должен зависеть от разбиения модулей.
export { lastExpectedTradeDay, tradeDayLag } from "./chart-session";
import {
  readDailyCandles,
  readFeedMeta,
  readFirstTradeDate,
  readLastTradeDate,
  writeDailyCandles,
  writeFeedMeta,
  type FeedMeta,
} from "./chart-store";

/** Tickers served by MOEX ISS (indices, currencies + TQBR shares) — plan-charts-v2 §1. */
export function isMoexTicker(ticker: string): boolean {
  return isMoexIndexTicker(ticker) || isMoexFxTicker(ticker) || isTqbrTicker(ticker);
}

export function isSupportedTicker(ticker: string): boolean {
  return isExternalTicker(ticker) || isMoexTicker(ticker) || isCbrChartTicker(ticker);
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
  /** Вид ряда: свечи или линия. */
  seriesKind: ChartSeriesKind;
  /** Единица значения ("%") — для доходностей ОФЗ. */
  unit: ChartUnit;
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
 * Глубина первичной загрузки по тикеру: у КБД ЦБ своя (3 года) — историю глубже
 * догружает фоновая задача, а не клиентский запрос.
 */
export function backfillDaysFor(ticker: string): number {
  return isCbrZcycTicker(ticker) ? CBR_ZCYC_BACKFILL_DAYS : BACKFILL_DAYS;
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
  deepStart: string | null = null,
): string {
  const start = windowStart(historyDays);
  // Глубокая история (индексы MOEX с 1997): вызывающий передаёт её один раз, пока полнота не отмечена.
  if (deepStart !== null) return deepStart;
  if (!lastStored) return start;
  // The cache does not reach far enough back → backfill from the window start.
  if (!reachesWindow(firstStored, historyDays)) return start;
  // Хвост с перекрытием: последний бар мог остаться незакрытым — переписываем его.
  const overlap = new Date(Date.parse(`${lastStored}T00:00:00Z`) - TAIL_OVERLAP_DAYS * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
  return overlap < start ? start : overlap;
}

interface FreshResult {
  candles: DailyCandle[];
  source: string;
  /** Провайдер уже записал свечи в SQLite — повторная запись не нужна. */
  alreadyWritten?: boolean;
}

async function fetchFresh(
  db: Database.Database,
  ticker: string,
  from: string,
  provider?: string,
): Promise<FreshResult> {
  if (provider === "tv") {
    return { candles: await fetchTvDaily(ticker), source: "tradingview" };
  }
  if (provider === "moex" && !isExternalTicker(ticker)) {
    return { candles: await fetchMoexDaily(ticker, from), source: MOEX_SOURCE };
  }
  if (isExternalTicker(ticker)) {
    const result = provider && provider !== "auto"
      ? await fetchExternalByProvider(ticker, from, provider)
      : await fetchExternalDaily(ticker, from);
    return { candles: result.candles, source: result.source };
  }
  if (isCbrZcycTicker(ticker)) return fetchCbrZcycForFeed(db, ticker, from);
  if (isCbrFxTicker(ticker)) {
    return { candles: await fetchCbrFxDaily(ticker, from), source: CBR_FX_SOURCE };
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
  options: { refresh?: boolean; provider?: string } = {},
): Promise<ChartFeedResult> {
  const key = `${ticker}:${options.refresh ? "force" : "auto"}:${options.provider ?? "auto"}`;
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
  options: { refresh?: boolean; provider?: string },
): Promise<ChartFeedResult> {
  const meta = readFeedMeta(db, ticker);
  const stored = readDailyCandles(db, ticker);
  const firstTradeDate = readFirstTradeDate(db, ticker);
  const lastTradeDate = readLastTradeDate(db, ticker);
  const series = seriesMetaFor(ticker);
  // Глубина окна: у КБД ЦБ своя (3 года) — глубже догружает фоновая задача.
  const historyDays = backfillDaysFor(ticker);
  // История догружается один раз на historyDays: переключение D → W → M
  // больше не тянет новый запрос. Флаг означает, что провайдер уже отдал всё.
  const historyComplete = meta?.history_complete === 1;
  const cachedCovers = historyComplete || reachesWindow(firstTradeDate, historyDays);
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
      seriesKind: series.seriesKind,
      unit: series.unit,
    };
  }
  try {
    // Глубокая история: индексы MOEX тянем с 1997, пока полнота не отмечена.
    const deepStart = isMoexIndexTicker(ticker) && !historyComplete ? MOEX_INDEX_HISTORY_START : null;
    const from = nextFetchFrom(firstTradeDate, lastTradeDate, historyDays, deepStart);
    const fresh = await fetchFresh(db, ticker, from, options.provider);
    // Провайдер КБД пишет в SQLite сам (все пять сроков за один запрос).
    const alreadyWritten = fresh.alreadyWritten === true;
    // Пустой ответ — ошибка провайдера: кеш не затираем, отдаём stale.
    if (fresh.candles.length === 0 && !alreadyWritten) throw new Error(`empty series for ${ticker}`);
    // Sort before writing: the provider's row order is not guaranteed, and the
    // last trade date must be derived from the store, not from the response.
    const candles = [...fresh.candles].sort((a, b) => a.date.localeCompare(b.date));
    if (!alreadyWritten) {
      writeDailyCandles(db, ticker, fresh.source, candles);
      const lastDate = readLastTradeDate(db, ticker) ?? lastTradeDate;
      // Провайдер не отдал ничего старше запрошенного начала — истории больше нет.
      const firstFresh = candles[0]?.date ?? "";
      const exhausted = firstFresh !== "" && firstFresh > from
        && Date.parse(`${firstFresh}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > BACKFILL_GAP_DAYS * MS_PER_DAY;
      writeFeedMeta(db, ticker, fresh.source, lastDate, "ok", new Date().toISOString(), historyComplete || exhausted);
    }
    const merged = readDailyCandles(db, ticker);
    return {
      points: merged,
      cached: false,
      stale: false,
      source: fresh.source,
      lagDays: tradeDayLag(ticker, readLastTradeDate(db, ticker)),
      lastFetchedAt: new Date().toISOString(),
      seriesKind: series.seriesKind,
      unit: series.unit,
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
        seriesKind: series.seriesKind,
        unit: series.unit,
      };
    }
    throw error;
  }
}

/** Aggregate the daily series into the requested timeframe. */
export function aggregateForTimeframe(points: DailyCandle[], tf: ChartTimeframe): DailyCandle[] {
  return aggregateDailyCandles(points, tf);
}
