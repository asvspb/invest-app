/**
 * @fileoverview Ленивая загрузка дневных свечей для sub-bar расчёта Volume Profile
 * на W/M/Y: RAM-кеш по тикеру + in-flight дедуп + мягкий фолбэк. 0 лишних
 * запросов, пока VP выключен или открыт дневной ТФ.
 */

import type { VpCandle } from "@shared/volume-profile-types";
import { fetchChart, type ChartResponse } from "./chart-fetch";

const dailyCache = new Map<string, VpCandle[]>();
const dailyInFlight = new Map<string, Promise<VpCandle[]>>();

function toVpCandles(resp: ChartResponse): VpCandle[] {
  return resp.points.map((p) => ({
    date: p.date, open: p.open, high: p.high, low: p.low, close: p.close,
    ...(p.volume !== undefined ? { volume: p.volume } : {}),
  }));
}

/** Синхронный доступ к уже загруженному дневному ряду. */
export function getVpDaily(ticker: string): VpCandle[] | undefined {
  return dailyCache.get(ticker);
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
      if (rows.length > 0) dailyCache.set(ticker, rows);
      return rows.length > 0 ? rows : (dailyCache.get(ticker) ?? []);
    })
    .catch((reason: unknown) => {
      console.warn(`Volume Profile: дневной ряд ${ticker} недоступен (${String(reason)}) — sub-bar деградирует`);
      return dailyCache.get(ticker) ?? [];
    })
    .finally(() => {
      if (dailyInFlight.get(ticker) === pending) dailyInFlight.delete(ticker);
    });
  dailyInFlight.set(ticker, pending);
  return pending;
}
