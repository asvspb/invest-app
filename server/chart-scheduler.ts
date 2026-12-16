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
import { deepenZcycHistory } from "./chart-zcyc-deepen";
import { deepenChartHistory } from "./chart-deepen";
import { readFeedMeta, readLastTradeDate } from "./chart-store";
import { lastExpectedTradeDay } from "./chart-feed";
import { liveQuoteDate } from "./quote-scheduler";

/** Первый проход — после старта сервера, чтобы не конкурировать с другими задачами. */
const STARTUP_DELAY_MS = 15_000;
/** Период полного обхода внешних тикеров. */
const PASS_INTERVAL_MS = 30 * 60_000;
/** Пауза между тикерами внутри прохода (не меньше паузы pacer'а в 10 с). */
const BETWEEN_TICKERS_MS = 25_000;
/** Тикер считается актуальным, если его бар не старше ожидаемого дня. */
const FRESH_TTL_MS = 4 * 60 * 60_000;
/** Период углубления истории КБД ОФЗ. */
const ZCYC_DEEPEN_INTERVAL_MS = 30 * 60_000;
/** Период углубления истории «Графика» (TQBR/внешние, spec-deep-history-backfill). */
const CHART_DEEPEN_INTERVAL_MS = 30 * 60_000;
/** Тикеров за проход углубления — не душить ISS/Stooq (межпроходная пауза есть). */
const CHART_DEEPEN_TICKERS_PER_PASS = 2;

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
    // Живая полоса уже дала бар не старше хранимого — повторный запрос
    // провайдера не нужен (иначе выжигаем суточную квоту Yahoo/FMP).
    const liveDate = liveQuoteDate(ticker);
    if (liveDate && lastTradeDate && liveDate <= lastTradeDate) continue;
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
 * Углубление истории КБД ОФЗ: первичная загрузка берёт 3 года, остальные годы
 * догружаются здесь, по чанкам — ЦБ отдаёт длинные диапазоны медленно.
 */
export async function runZcycDeepenPass(db: Database.Database): Promise<void> {
  try {
    const loaded = await deepenZcycHistory(db);
    if (loaded > 0) console.info(`Chart scheduler: КБД догружено чанков — ${loaded}`);
  } catch (error) {
    console.warn("Chart scheduler КБД:", (error as Error).message);
  }
}

/** Углубление истории TQBR/внешних «Графика» — понемногу за проход (TQBR с 2007, внешние от Stooq). */
export async function runChartDeepenPass(db: Database.Database): Promise<void> {
  try {
    const written = await deepenChartHistory(db, { maxTickers: CHART_DEEPEN_TICKERS_PER_PASS });
    if (written > 0) console.info(`Chart scheduler: история «Графика» догружена баров — ${written}`);
  } catch (error) {
    console.warn("Chart scheduler deepen:", (error as Error).message);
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
  // Углубление истории КБД — отдельный таймер: он ходит в ЦБ чаще и не должен
  // ждать очереди внешних тикеров (у них пауза 25 с между запросами).
  const deepenTimer = setInterval(() => {
    if (stopped) return;
    void runZcycDeepenPass(db);
  }, ZCYC_DEEPEN_INTERVAL_MS);
  const deepenStartup = setTimeout(() => {
    if (!stopped) void runZcycDeepenPass(db);
  }, STARTUP_DELAY_MS);
  // Углубление истории TQBR/внешних — свой таймер (ISS/Stooq не должны
  // конкурировать с внешним проходом по свежести).
  const chartDeepenTimer = setInterval(() => {
    if (stopped) return;
    void runChartDeepenPass(db);
  }, CHART_DEEPEN_INTERVAL_MS);
  const chartDeepenStartup = setTimeout(() => {
    if (!stopped) void runChartDeepenPass(db);
  }, STARTUP_DELAY_MS + 5_000);
  return () => {
    stopped = true;
    clearInterval(timer);
    clearTimeout(startup);
    clearInterval(deepenTimer);
    clearTimeout(deepenStartup);
    clearInterval(chartDeepenTimer);
    clearTimeout(chartDeepenStartup);
  };
}
