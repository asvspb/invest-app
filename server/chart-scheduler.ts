/**
 * @fileoverview Фоновое обновление внешних котировок.
 *
 * Клиент читает данные из SQLite мгновенно, а обращения к провайдеру идут
 * отсюда — строго по одному тикеру с паузой. Так квота внешних источников
 * (Yahoo режет по частоте запросов с IP) физически не выжигается.
 */

import type Database from "better-sqlite3";
import { EXTERNAL_TICKERS } from "./external-candles";
import { loadChartSeries } from "./chart-feed";
import { readFeedMeta, readLastTradeDate } from "./chart-store";
import { lastExpectedTradeDay } from "./chart-feed";

/** Первый проход — после старта сервера, чтобы не конкурировать с другими задачами. */
const STARTUP_DELAY_MS = 15_000;
/** Период полного обхода внешних тикеров. */
const PASS_INTERVAL_MS = 30 * 60_000;
/** Пауза между тикерами внутри прохода (не меньше паузы pacer'а в 10 с). */
const BETWEEN_TICKERS_MS = 25_000;
/** Тикер считается актуальным, если его бар не старше ожидаемого дня. */
const FRESH_TTL_MS = 4 * 60 * 60_000;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Нужен ли проход по тикеру: бар отстаёт либо кеш старше четырёх часов. */
function needsUpdate(
  ticker: string,
  lastTradeDate: string | null,
  lastFetchedAt: string | null,
): boolean {
  if (!lastTradeDate) return true;
  if (lastTradeDate < lastExpectedTradeDay(ticker)) return true;
  if (!lastFetchedAt) return true;
  const age = Date.now() - Date.parse(lastFetchedAt);
  return Number.isNaN(age) || age > FRESH_TTL_MS;
}

/** Один последовательный проход по внешним тикерам. */
export async function runExternalPass(db: Database.Database): Promise<void> {
  for (const ticker of Object.keys(EXTERNAL_TICKERS)) {
    const meta = readFeedMeta(db, ticker);
    const lastTradeDate = readLastTradeDate(db, ticker);
    if (!needsUpdate(ticker, lastTradeDate, meta?.last_fetched_at ?? null)) continue;
    try {
      await loadChartSeries(db, ticker);
    } catch (error) {
      console.warn(`Chart scheduler ${ticker}:`, (error as Error).message);
    }
    await delay(BETWEEN_TICKERS_MS);
  }
}

/**
 * Запускает фоновые обновления. Возвращает функцию остановки —
 * её зовут при закрытии сервера, чтобы не осталось таймеров.
 */
export function startChartExternalRefresh(db: Database.Database): () => void {
  let stopped = false;
  const timer = setInterval(() => {
    if (stopped) return;
    void runExternalPass(db);
  }, PASS_INTERVAL_MS);
  // Первый проход — позже, чтобы не мешать стартовым запросам.
  const startup = setTimeout(() => {
    if (!stopped) void runExternalPass(db);
  }, STARTUP_DELAY_MS);
  return () => {
    stopped = true;
    clearInterval(timer);
    clearTimeout(startup);
  };
}
