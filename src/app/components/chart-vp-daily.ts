/**
 * @fileoverview Ленивая загрузка дневных свечей для sub-bar расчёта Volume Profile
 * на W/M/Y: RAM-кеш по тикеру + in-flight дедуп + мягкий фолбэк. 0 лишних
 * запросов, пока VP выключен или открыт дневной ТФ.
 */

import type { VpCandle } from "@shared/volume-profile-types";
import type { LiveQuote } from "@shared/quote-merge";
import { fetchChart, type ChartResponse } from "./chart-fetch";

const MAX_DAILY_CACHE = 20;
const dailyCache = new Map<string, VpCandle[]>();
const dailyInFlight = new Map<string, Promise<VpCandle[]>>();

function cacheSet(ticker: string, rows: VpCandle[]): void {
  dailyCache.delete(ticker);
  dailyCache.set(ticker, rows);
  while (dailyCache.size > MAX_DAILY_CACHE) {
    const oldest = dailyCache.keys().next().value;
    if (oldest === undefined) break;
    dailyCache.delete(oldest);
  }
}

function toVpCandles(resp: ChartResponse): VpCandle[] {
  return resp.points.map((p) => ({
    date: p.date, open: p.open, high: p.high, low: p.low, close: p.close,
    ...(p.volume !== undefined ? { volume: p.volume } : {}),
  }));
}

/** Синхронный доступ к уже загруженному дневному ряду (с LRU-обновлением). */
export function getVpDaily(ticker: string): VpCandle[] | undefined {
  const rows = dailyCache.get(ticker);
  if (rows) {
    dailyCache.delete(ticker);
    dailyCache.set(ticker, rows);
  }
  return rows;
}

/** Сброс RAM-кеша (тесты/диагностика). */
export function clearVpDailyCache(ticker?: string): void {
  if (ticker === undefined) dailyCache.clear();
  else dailyCache.delete(ticker);
}

/** Дневной ряд тикера через /api/chart: кеш, in-flight дедуп, мягкий фолбэк. */
export function loadVpDaily(ticker: string, signal: AbortSignal): Promise<VpCandle[]> {
  const cached = dailyCache.get(ticker);
  if (cached && cached.length > 0) return Promise.resolve(cached);
  const inflight = dailyInFlight.get(ticker);
  if (inflight) return inflight;
  const pending = fetchChart(ticker, "D", false, "auto", signal)
    .then((resp) => {
      const rows = toVpCandles(resp);
      if (rows.length > 0) cacheSet(ticker, rows);
      return rows.length > 0 ? rows : (getVpDaily(ticker) ?? []);
    })
    .catch((reason: unknown) => {
      console.warn(`Volume Profile: дневной ряд ${ticker} недоступен (${String(reason)}) — sub-bar деградирует`);
      return getVpDaily(ticker) ?? [];
    })
    .finally(() => {
      if (dailyInFlight.get(ticker) === pending) dailyInFlight.delete(ticker);
    });
  dailyInFlight.set(ticker, pending);
  return pending;
}

/** Накладывает живой дневной бар на копию ряда (кеш не мутируется). */
export function applyLiveDailyQuote(daily: VpCandle[], quote: LiveQuote): VpCandle[] {
  const last = daily[daily.length - 1];
  if (!last) return daily;
  if (quote.date === last.date) {
    const merged: VpCandle = {
      ...last,
      high: Math.max(last.high, quote.high),
      low: Math.min(last.low, quote.low),
      close: quote.close,
      ...(quote.volume !== undefined ? { volume: quote.volume } : {}),
    };
    return [...daily.slice(0, -1), merged];
  }
  if (quote.date > last.date) {
    return [...daily, {
      date: quote.date, open: quote.open, high: quote.high, low: quote.low, close: quote.close,
      ...(quote.volume !== undefined ? { volume: quote.volume } : {}),
    }];
  }
  return daily;
}
