/**
 * @fileoverview Планировщик минутного контура котировок: fast lane (60 с) и
 * slow lane (600 с), RAM-кеш последних баров и запись последнего бара в SQLite.
 */

import {
  fetchBinanceDailyQuote,
  fetchMoexCetsQuotes,
  fetchMoexFortsBrQuote,
  fetchMoexIndexQuotes,
  fetchMoexSectorQuotes,
  fetchMoexTqbrQuotes,
  quoteFromCandle,
  quoteFromIssRow,
  type QuoteBar,
} from "./quote-providers";
import { fetchSlowLaneQuote } from "./quote-slow-lane";
import { resolveQuoteRoute } from "./quote-routing";

const FAST_INTERVAL_MS = 60_000;
const SLOW_INTERVAL_MS = 600_000;
/** Пауза между батчами fast lane — щадяще к MOEX ISS. */
const FAST_BATCH_PAUSE_MS = 1_000;
/** Пауза между тикерами slow lane. */
const SLOW_TICKER_PAUSE_MS = 15_000;
/** TTL активного тикера (приоритет опроса) — 3 мин. */
const ACTIVE_TTL_MS = 3 * 60_000;
/** Допустимое относительное изменение бара — страховка от подмены шкалы. */
export const MAX_JUMP_RATIO = 0.30;
/** Задержка стартового прогона fast lane — сервер успевает поднять БД. */
const WARMUP_FAST_MS = 2_000;
/** Задержка стартового прогона slow lane: медленная полоса не горит. */
const WARMUP_SLOW_MS = 10_000;

/** RAM-кеш последних баров по тикерам. */
const cache = new Map<string, QuoteBar>();
/** Активные тикеры (приоритет): тикер → время последней регистрации. */
const activeTickers = new Map<string, number>();
let lastClose: Map<string, number> = new Map();

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

/** Регистрация тикера как активного (опрос вперёд). */
export function markActive(ticker: string, now: Date = new Date()): void {
  activeTickers.set(ticker, now.getTime());
}

/** Активные тикеры, у которых не истёк TTL. */
export function activeTickersList(now: Date = new Date()): string[] {
  const cutoff = now.getTime() - ACTIVE_TTL_MS;
  for (const [ticker, at] of activeTickers) {
    if (at < cutoff) activeTickers.delete(ticker);
  }
  return [...activeTickers.keys()];
}

/** Бар из RAM-кеша. */
export function cachedQuote(ticker: string): QuoteBar | undefined {
  return cache.get(ticker);
}

/** Все бары из RAM-кеша. */
export function allCachedQuotes(): Record<string, QuoteBar> {
  return Object.fromEntries(cache.entries());
}

/** Дата последнего живого бара по тикеру (null — живой котировки не было). */
export function liveQuoteDate(ticker: string): string | null {
  return cache.get(ticker)?.date ?? null;
}

/** Аномалия шкалы: скачок close больше MAX_JUMP_RATIO — бар не принимается. */
export function isPlausibleBar(ticker: string, close: number): boolean {
  const prev = lastClose.get(ticker);
  if (prev === undefined || prev <= 0) return true;
  return Math.abs(close - prev) / prev <= MAX_JUMP_RATIO;
}

/**
 * Сохранить бар в RAM-кеш.
 *
 * В историю (chart_candles_daily) живой бар НЕ пишется: там у каждого тикера
 * своя шкала и один источник. Прокси (BR-фьючерс, PAXG) иначе оказались бы
 * рядом со спотовой историей — ровно тот дефект, что давал «призрачные точки».
 * Живой бар живёт в RAM и отдаётся через /api/quotes; клиент сам вливает его
 * в ряд (mergeLiveBar) и точечно обновляет серию.
 */
export function storeQuote(bar: QuoteBar): void {
  if (!isPlausibleBar(bar.ticker, bar.close)) {
    console.warn(`Quote ${bar.ticker}: аномальный скачок close=${bar.close} — бар отброшен`);
    return;
  }
  lastClose.set(bar.ticker, bar.close);
  cache.set(bar.ticker, bar);
}

/** Записать бар в RAM-кеш без SQLite (для тестов). */
export function putQuote(bar: QuoteBar): void {
  cache.set(bar.ticker, bar);
}

/** Сброс состояния (тесты). */
export function resetQuoteScheduler(): void {
  cache.clear();
  activeTickers.clear();
  lastClose = new Map();
}

async function applyIssBatch(
  rows: Map<string, { secid: string; last: number | null; open: number | null; high: number | null; low: number | null; date: string; volume?: number }>,
  now: Date,
): Promise<void> {
  for (const [ticker, row] of rows) {
    const route = resolveQuoteRoute(ticker);
    if (!route) continue;
    const bar = quoteFromIssRow(row, route, now);
    if (bar) storeQuote(bar);
  }
}

/**
 * Батч ISS в безопасной обёртке: сбой одного борда (таймаут, cooldown)
 * не должен отменять остальные борды и Binance.
 */
async function safeBatch<T>(label: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (error) {
    console.warn(`Quote batch ${label}:`, (error as Error).message);
    return null;
  }
}

/** Fast lane: MOEX-батчи + Binance. */
export async function runFastLane(now: Date = new Date()): Promise<void> {
  const active = new Set(activeTickersList(now));
  const extraTqbr = [...active].filter((t) => t.endsWith(".TQBR"));

  const indexRows = await safeBatch("moex-index", fetchMoexIndexQuotes);
  await delay(FAST_BATCH_PAUSE_MS);
  const sectorRows = await safeBatch("moex-sector", fetchMoexSectorQuotes);
  await delay(FAST_BATCH_PAUSE_MS);
  const cetsRows = await safeBatch("moex-cets", fetchMoexCetsQuotes);
  await delay(FAST_BATCH_PAUSE_MS);
  const tqbrRows = await safeBatch("moex-tqbr", () => fetchMoexTqbrQuotes(extraTqbr));
  await delay(FAST_BATCH_PAUSE_MS);
  const brRow = await safeBatch("moex-forts", () => fetchMoexFortsBrQuote(now));

  if (indexRows) await applyIssBatch(indexRows, now);
  if (sectorRows) await applyIssBatch(sectorRows, now);
  if (cetsRows) await applyIssBatch(cetsRows, now);
  if (tqbrRows) await applyIssBatch(tqbrRows, now);
  if (brRow) {
    const route = resolveQuoteRoute("cb.f");
    if (route) {
      const bar = quoteFromIssRow(brRow, route, now);
      if (bar) storeQuote(bar);
    }
  }
  for (const symbol of ["BTCUSDT", "PAXGUSDT"]) {
    const route = resolveQuoteRoute(symbol === "BTCUSDT" ? "btc.v" : "xauusd");
    if (!route) continue;
    try {
      const candle = await fetchBinanceDailyQuote(symbol);
      if (candle) storeQuote(quoteFromCandle(candle, route, now));
    } catch (error) {
      console.warn(`Quote ${route.ticker}:`, (error as Error).message);
    }
  }
}

/** Slow lane: 10-минутные тикеры. */
export async function runSlowLane(now: Date = new Date()): Promise<void> {
  const active = activeTickersList(now);
  const order = ["dx.f", "cl.f", "hg.f", "xagusd", "xptusd"];
  const sorted = [...order].sort((a, b) => Number(active.includes(b)) - Number(active.includes(a)));
  for (const ticker of sorted) {
    const route = resolveQuoteRoute(ticker);
    if (!route) continue;
    try {
      const candle = await fetchSlowLaneQuote(ticker);
      if (candle) storeQuote(quoteFromCandle(candle, route, now));
    } catch (error) {
      console.warn(`Quote ${ticker}:`, (error as Error).message);
    }
    await delay(SLOW_TICKER_PAUSE_MS);
  }
}

/** Запуск фоновых проходов; возвращает функцию остановки. */
export function startQuoteScheduler(): () => void {
  let stopped = false;
  let fastRunning = false;
  let slowRunning = false;

  const runFast = (): void => {
    if (stopped || fastRunning) return;
    fastRunning = true;
    void runFastLane().catch((error: unknown) => {
      console.warn("Quote fast lane:", (error as Error).message);
    }).finally(() => { fastRunning = false; });
  };

  const runSlow = (): void => {
    if (stopped || slowRunning) return;
    slowRunning = true;
    void runSlowLane().catch((error: unknown) => {
      console.warn("Quote slow lane:", (error as Error).message);
    }).finally(() => { slowRunning = false; });
  };

  const fastTimer = setInterval(runFast, FAST_INTERVAL_MS);
  const slowTimer = setInterval(runSlow, SLOW_INTERVAL_MS);
  // Стартовый прогрев: после рестарта сервера RAM-кеш не должен быть пустым
  // минуту (fast) и десять минут (slow).
  const warmupFast = setTimeout(runFast, WARMUP_FAST_MS);
  const warmupSlow = setTimeout(runSlow, WARMUP_SLOW_MS);

  return () => {
    stopped = true;
    clearInterval(fastTimer);
    clearInterval(slowTimer);
    clearTimeout(warmupFast);
    clearTimeout(warmupSlow);
  };
}
