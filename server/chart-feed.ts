/**
 * @fileoverview Chart feed orchestration: incremental load from the SQLite cache
 * (chart_candles_daily) with a TTL check, stale-while-revalidate fast path
 * (spec-chart-stale-while-revalidate §2.2), refresh from the upstream provider,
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
import { fetchExternalByProvider, fetchExternalDaily, isExternalTicker, isPriceOnlyDegradedExternal } from "./external-candles";
import { fetchMoexDaily, isMoexFxTicker, isMoexIndexTicker, isTqbrTicker, MOEX_INDEX_HISTORY_START } from "./chart-moex";
import {
  CBR_FX_SOURCE,
  CBR_KEY_RATE_SOURCE,
  fetchCbrFxDaily,
  fetchCbrKeyRateDaily,
  fetchCbrZcycForFeed,
  isCbrChartTicker,
  isCbrFxTicker,
  isCbrKeyRateTicker,
  isCbrZcycTicker,
} from "./chart-cbr";
import { seriesMetaFor } from "./chart-series-meta";
import { backfillDaysFor, lastExpectedTradeDay, nextFetchFrom, reachesWindow, tradeDayLag } from "./chart-session";
import { isRevalidating, runSerializedFetch, tryStartBackgroundRevalidate } from "./chart-feed-swr";
import { adjustForSplits, type SplitAdjustEvent } from "../src/shared/chart-split-adjust";
import { isSyntheticTicker } from "../src/shared/synthetic-series";

// Сессии, отставание и граница догрузки живут в chart-session (лимит 300 строк
// на файл), но экспортируются и отсюда — импорт не должен зависеть от разбиения.
export { backfillDaysFor, lastExpectedTradeDay, nextFetchFrom, tradeDayLag } from "./chart-session";
import {
  readDailyCandles,
  readFeedMeta,
  readFirstTradeDate,
  readLastTradeDate,
  writeDailyCandles,
  writeFeedMeta,
} from "./chart-store";

/** Tickers served by MOEX ISS (indices, currencies + TQBR shares) — plan-charts-v2 §1. */
export function isMoexTicker(ticker: string): boolean {
  return isMoexIndexTicker(ticker) || isMoexFxTicker(ticker) || isTqbrTicker(ticker);
}

export function isSupportedTicker(ticker: string): boolean {
  return isExternalTicker(ticker) || isMoexTicker(ticker) || isCbrChartTicker(ticker) || isSyntheticTicker(ticker);
}

/** TTL кеша: дневной ряд меняется раз в сутки. Клиент принудительно обновляет
 *  данные при открытии вкладки, поэтому фоновая частота держится низкой —
 *  внешние провайдеры (Yahoo) отвечают 429 на частые запросы. */
const FEED_TTL_MS = 60 * 60 * 1000;
/** Когда хранилище отстаёт от ожидаемого дня — проверяем провайдера чаще. */
const BEHIND_TTL_MS = 20 * 60 * 1000;
/** После неудачи не дёргаем провайдера: внешние источники лимитируют частоту запросов. */
const ERROR_BACKOFF_MS = 15 * 60 * 1000;
const MOEX_SOURCE = "moex_iss";
const MS_PER_DAY = 86_400_000;

export interface ChartFeedResult {
  points: DailyCandle[];
  cached: boolean;
  stale: boolean;
  /** Фоновое обновление провайдером уже запущено — клиент повторит GET. */
  revalidating: boolean;
  source: string;
  /** Отставание от последнего ожидаемого торгового дня (в торговых днях). */
  lagDays: number;
  /** Момент последней попытки обновления у провайдера. */
  lastFetchedAt: string | null;
  /** Вид ряда: свечи или линия. */
  seriesKind: ChartSeriesKind;
  /** Единица значения ("%") — для доходностей ОФЗ. */
  unit: ChartUnit;
  /** Корректировки истории на сплиты (TD-61); пустой массив — их не было. */
  splitAdjustments: SplitAdjustEvent[];
}

/**
 * TD-61: корректировка истории на сплиты — только биржевые акции MOEX ISS
 * (источник moex_iss + тикер TQBR); КБД/прокси/внешние ряды не трогаем (§6 ТЗ).
 */
function splitAdjusted(
  ticker: string,
  source: string,
  candles: DailyCandle[],
): { points: DailyCandle[]; splitAdjustments: SplitAdjustEvent[] } {
  if (source !== MOEX_SOURCE || !isTqbrTicker(ticker)) {
    return { points: candles, splitAdjustments: [] };
  }
  const result = adjustForSplits(candles);
  return { points: result.candles, splitAdjustments: result.adjustments };
}

function metaIsFresh(meta: ReturnType<typeof readFeedMeta>, ttlMs: number): boolean {
  if (!meta) return false;
  const fetched = Date.parse(meta.last_fetched_at);
  if (Number.isNaN(fetched)) return false;
  const age = Date.now() - fetched;
  // После неудачи — откат, иначе каждый запрос клиента снова долбит провайдера.
  if (meta.status === "error") return age < ERROR_BACKOFF_MS;
  return age < ttlMs;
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
  if (isCbrKeyRateTicker(ticker)) {
    return { candles: await fetchCbrKeyRateDaily(ticker, from), source: CBR_KEY_RATE_SOURCE };
  }
  if (isCbrFxTicker(ticker)) {
    return { candles: await fetchCbrFxDaily(ticker, from), source: CBR_FX_SOURCE };
  }
  const candles = await fetchMoexDaily(ticker, from);
  return { candles, source: MOEX_SOURCE };
}

/**
 * Fetch from the provider and persist (candles + meta) to SQLite. Throws on
 * failure after writing the error backoff — both sync and background callers
 * rely on this single error path.
 */
async function fetchFreshAndPersist(
  db: Database.Database,
  ticker: string,
  from: string,
  provider: string | undefined,
  series: ReturnType<typeof seriesMetaFor>,
): Promise<ChartFeedResult> {
  try {
    const fresh = await fetchFresh(db, ticker, from, provider);
    // Провайдер КБД пишет в SQLite сам (все пять сроков за один запрос).
    const alreadyWritten = fresh.alreadyWritten === true;
    // Пустой ответ — ошибка провайдера: кеш не затираем, отдаём stale.
    if (fresh.candles.length === 0 && !alreadyWritten) throw new Error(`empty series for ${ticker}`);
    // Sort before writing: the provider's row order is not guaranteed, and the
    // last trade date must be derived from the store, not from the response.
    const candles = [...fresh.candles].sort((a, b) => a.date.localeCompare(b.date));
    const priceOnlyDegraded = isPriceOnlyDegradedExternal(ticker, candles);
    if (!alreadyWritten) {
      // Правило A: пустой volume-тикер (после очистки) не засевается price-only рядом.
      if (priceOnlyDegraded && !provider && readLastTradeDate(db, ticker) === null) {
        throw new Error(`refusing to seed empty volume-expected ticker ${ticker} from price-only source ${fresh.source}`);
      }
      writeDailyCandles(db, ticker, fresh.source, candles);
      const lastDate = readLastTradeDate(db, ticker);
      // Провайдер не отдал ничего старше запрошенного начала — истории больше нет.
      const firstFresh = candles[0]?.date ?? "";
      const exhausted = firstFresh !== "" && firstFresh > from
        && Date.parse(`${firstFresh}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 7 * MS_PER_DAY;
      // Правило B: price-only fallback не поднимает history_complete на непустом тикере.
      writeFeedMeta(db, ticker, fresh.source, lastDate, "ok", new Date().toISOString(),
        readFeedMeta(db, ticker)?.history_complete === 1 || (!priceOnlyDegraded && exhausted));
    }
    const merged = splitAdjusted(ticker, fresh.source, readDailyCandles(db, ticker));
    return {
      points: merged.points,
      cached: false,
      stale: false,
      revalidating: false,
      source: fresh.source,
      lagDays: tradeDayLag(ticker, readLastTradeDate(db, ticker)),
      lastFetchedAt: new Date().toISOString(),
      seriesKind: series.seriesKind,
      unit: series.unit,
      splitAdjustments: merged.splitAdjustments,
    };
  } catch (error) {
    console.error(`Chart feed ${ticker} failed:`, (error as Error).message);
    writeFeedMeta(db, ticker, readFeedMeta(db, ticker)?.source ?? "unknown", readLastTradeDate(db, ticker), "error");
    throw error;
  }
}

/**
 * Daily candles for a ticker, refreshed when the cache is stale.
 * Never throws: on provider failure the stored series is served with stale=true.
 */
export function loadChartSeries(
  db: Database.Database,
  ticker: string,
  options: { refresh?: boolean; provider?: string } = {},
): Promise<ChartFeedResult> {
  return loadChartSeriesInner(db, ticker, options);
}

async function loadChartSeriesInner(
  db: Database.Database,
  ticker: string,
  options: { refresh?: boolean; provider?: string },
): Promise<ChartFeedResult> {
  const meta = readFeedMeta(db, ticker);
  const stored = readDailyCandles(db, ticker);
  const lastTradeDate = readLastTradeDate(db, ticker);
  const series = seriesMetaFor(ticker);
  // Глубина окна: у КБД ЦБ своя (3 года) — глубже догружает фоновая задача.
  const historyDays = backfillDaysFor(ticker);
  const cachedCovers = meta?.history_complete === 1 || reachesWindow(readFirstTradeDate(db, ticker), historyDays);
  // Хранилище отстаёт от ожидаемого дня — провайдер, возможно, уже отдал новый бар.
  const behind = lastTradeDate !== null && lastTradeDate < lastExpectedTradeDay(ticker);
  const isFresh = metaIsFresh(meta, behind ? BEHIND_TTL_MS : FEED_TTL_MS);
  // Глубокая история: индексы MOEX тянем с 1997, пока полнота не отмечена.
  const deepStart = isMoexIndexTicker(ticker) && meta?.history_complete !== 1 ? MOEX_INDEX_HISTORY_START : null;
  const from = nextFetchFrom(readFirstTradeDate(db, ticker), lastTradeDate, historyDays, deepStart);
  const adjustedStored = splitAdjusted(ticker, meta?.source ?? "", stored);
  const fromStored = (stale: boolean): ChartFeedResult => ({
    points: adjustedStored.points,
    cached: true,
    stale,
    revalidating: false,
    source: meta?.source ?? "",
    lagDays: tradeDayLag(ticker, lastTradeDate),
    lastFetchedAt: meta?.last_fetched_at ?? null,
    seriesKind: series.seriesKind,
    unit: series.unit,
    splitAdjustments: adjustedStored.splitAdjustments,
  });

  // Ветка А — свежий кеш. Кеш после неудачи отдаём с признаком «устарело».
  if (!options.refresh && stored.length > 0 && isFresh && cachedCovers) {
    return fromStored(meta?.status === "error");
  }
  // Ветка Б — SWR fast-path: отдаём кеш сразу, обновление провайдером идёт фоном.
  if (!options.refresh && stored.length > 0) {
    const inBackoff = isFresh && meta?.status === "error";
    if (inBackoff && !isRevalidating(ticker)) return fromStored(true);
    const revalidating = tryStartBackgroundRevalidate(
      ticker,
      options.provider,
      from,
      Date.now(),
      () => fetchFreshAndPersist(db, ticker, from, options.provider, series),
    );
    return { ...fromStored(true), revalidating };
  }
  // Ветка В — синхронный fetch (refresh=true ИЛИ пустое хранилище).
  const outcome = await runSerializedFetch(
    ticker,
    options.provider,
    from,
    () => fetchFreshAndPersist(db, ticker, from, options.provider, series),
  );
  if (outcome.ok) return outcome.value as ChartFeedResult;
  if (stored.length > 0) return fromStored(true);
  throw outcome.error;
}

/** Aggregate the daily series into the requested timeframe. */
export function aggregateForTimeframe(points: DailyCandle[], tf: ChartTimeframe): DailyCandle[] {
  return aggregateDailyCandles(points, tf);
}
