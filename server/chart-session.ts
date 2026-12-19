/**
 * @fileoverview Торговые сессии рынков: время закрытия и отставание данных.
 * Вынесено из chart-feed, чтобы тот не превышал лимит в 300 строк.
 */

import { isExternalTicker } from "./external-candles";
import {
  CBR_KEY_RATE_START, CBR_ZCYC_BACKFILL_DAYS, isCbrChartTicker, isCbrKeyRateTicker, isCbrZcycTicker,
} from "./chart-cbr";

const MS_PER_DAY = 86_400_000;
/** Глубина первичной загрузки дневной истории: хватает и для D, и для W/M/Y. */
const BACKFILL_DAYS = 2000;
/** Перекрытие хвоста: последний бар мог быть не закрыт — переписываем его. */
const TAIL_OVERLAP_DAYS = 3;
/**
 * Tolerance for the backfill check: the first trading candle of a window that
 * starts on a weekend or a holiday falls a few calendar days after the window
 * start. Without this gap every TTL expiry would re-download the whole window.
 */
const BACKFILL_GAP_DAYS = 7;
/** MOEX публикует дневной бар вечером МСК (16:00 UTC), CME/ICE — ночью (22:30 UTC). */
const MOEX_CLOSE_MINUTES = 16 * 60;
const US_FUTURES_CLOSE_MINUTES = 22 * 60 + 30;
/** ЦБ публикует курсы и КБД вечером МСК (18:00 UTC). */
const CBR_CLOSE_MINUTES = 18 * 60;
/** Крипта торгуется круглосуточно — выходных у неё нет. */
const CRYPTO_TICKER = "btc.v";

/** Часы закрытия сессии (UTC) и признак выходных для каждого рынка. */
function sessionProfile(ticker: string): { closeMinutes: number; weekend: boolean } {
  if (ticker === CRYPTO_TICKER) return { closeMinutes: 0, weekend: false };
  if (isExternalTicker(ticker)) return { closeMinutes: US_FUTURES_CLOSE_MINUTES, weekend: true };
  if (isCbrChartTicker(ticker)) return { closeMinutes: CBR_CLOSE_MINUTES, weekend: true };
  return { closeMinutes: MOEX_CLOSE_MINUTES, weekend: true };
}

/**
 * Последний торговый день, бар за который провайдер уже должен был опубликовать.
 * До закрытия сессии свежим считается предыдущий день.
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
 * Глубина первичной загрузки по тикеру: у КБД ЦБ своя (3 года) — историю глубже
 * догружает фоновая задача, а не клиентский запрос. У ключевой ставки история
 * маленькая (одна HTML-страница с 2013 года) — берём её целиком.
 */
export function backfillDaysFor(ticker: string): number {
  if (isCbrZcycTicker(ticker)) return CBR_ZCYC_BACKFILL_DAYS;
  if (isCbrKeyRateTicker(ticker)) {
    const todayStart = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    return Math.max(1, Math.ceil((todayStart - Date.parse(`${CBR_KEY_RATE_START}T00:00:00Z`)) / MS_PER_DAY));
  }
  return BACKFILL_DAYS;
}

/** Start of the requested history window (calendar days back from today). */
function windowStart(historyDays: number): string {
  return new Date(Date.now() - historyDays * MS_PER_DAY).toISOString().slice(0, 10);
}

/** True when the first stored candle reaches the window start (gap tolerance). */
export function reachesWindow(firstStored: string | null, historyDays: number): boolean {
  if (!firstStored) return false;
  const gapStart = new Date(Date.parse(`${windowStart(historyDays)}T00:00:00Z`) + BACKFILL_GAP_DAYS * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
  return firstStored <= gapStart;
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
