/**
 * @fileoverview Торговые сессии рынков: время закрытия и отставание данных.
 * Вынесено из chart-feed, чтобы тот не превышал лимит в 300 строк.
 */

import { isExternalTicker } from "./external-candles";
import { isCbrChartTicker } from "./chart-cbr";

const MS_PER_DAY = 86_400_000;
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
