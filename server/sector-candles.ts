/**
 * @fileoverview RAM-кеш дневных OHLC-свечей секторных индексов MOEX + Pro-сигналы.
 * Секторные индексы не имеют рыночных объёмов → volume = 0 (жёсткий инвариант).
 * Единственный владелец истории секторов (RS считается по этому же 400-дневному ряду).
 */

import { fetchWithTimeout, isHostCoolingDown, isRecord } from "./http";
import type { Candle } from "../src/shared/indicators";
import type { SectorProSignal } from "../src/shared/sector-signals";
import { computeSectorProSignal } from "../src/shared/sector-signals";
import { SECTOR_WATCHLIST } from "../src/shared/sector-rules";

const ISS_INDEX = "http://iss.moex.com/iss/engines/stock/markets/index/securities";
const ISS_HISTORY = "http://iss.moex.com/iss/history/engines/stock/markets/index/securities";
const CANDLE_HISTORY_DAYS = 400;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
export const PRO_REFRESH_TTL_MS = 60 * 60 * 1000;
export const IMOEX_TICKER = "IMOEX";

const candleCache = new Map<string, Candle[]>();
let lastRefreshedAt = 0;
let inFlightRefresh: Promise<void> | null = null;

const isPosFinite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** Текущее значение индекса из marketdata. */
function readCurrent(raw: unknown): number | null {
  if (!isRecord(raw) || !isRecord(raw.marketdata)) return null;
  const { columns, data } = raw.marketdata;
  if (!Array.isArray(columns) || !Array.isArray(data)) return null;
  const row = data[0];
  if (!Array.isArray(row)) return null;
  for (const name of ["CURRENTVALUE", "LASTVALUE", "MARKETPRICE", "LAST"]) {
    const idx = columns.indexOf(name);
    const value = idx >= 0 ? row[idx] : null;
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

export async function fetchCurrent(ticker: string): Promise<number | null> {
  const resp = await fetchWithTimeout(`${ISS_INDEX}/${ticker}.json?iss.meta=off&iss.only=marketdata`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return readCurrent(await resp.json());
}

/** Разбор страницы ISS history в свечи: OPEN/HIGH/LOW = null → фолбэк на CLOSE (TR-индексы). */
export function parseIssIndexCandles(raw: unknown): Candle[] {
  if (!isRecord(raw) || !isRecord(raw.history)) return [];
  const columns = raw.history.columns;
  const data = raw.history.data;
  if (!Array.isArray(columns) || !Array.isArray(data)) return [];
  const dateIdx = columns.indexOf("TRADEDATE");
  const openIdx = columns.indexOf("OPEN");
  const highIdx = columns.indexOf("HIGH");
  const lowIdx = columns.indexOf("LOW");
  const closeIdx = columns.indexOf("CLOSE");
  if (dateIdx < 0 || closeIdx < 0) return [];

  const byDate = new Map<string, Candle>();
  for (const row of data) {
    if (!Array.isArray(row)) continue;
    const date = row[dateIdx];
    const close = row[closeIdx];
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (!isPosFinite(close)) continue;
    const rawOpen = row[openIdx];
    const rawHigh = row[highIdx];
    const rawLow = row[lowIdx];
    const open = isPosFinite(rawOpen) ? rawOpen : close;
    const high = isPosFinite(rawHigh) ? Math.max(rawHigh, open, close) : Math.max(open, close);
    const low = isPosFinite(rawLow) ? Math.min(rawLow, open, close) : Math.min(open, close);
    byDate.set(date, { date, open, high, low, close, volume: 0 });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Полная история свечей по тикеру, страницами по 100 строк. */
export async function fetchSectorCandles(ticker: string): Promise<Candle[]> {
  const till = new Date().toLocaleDateString("sv-SE");
  const from = new Date(Date.now() - CANDLE_HISTORY_DAYS * 86_400_000).toLocaleDateString("sv-SE");
  const candles: Candle[] = [];
  for (let start = 0; start < MAX_PAGES * PAGE_SIZE; start += PAGE_SIZE) {
    const url = `${ISS_HISTORY}/${ticker}.json?from=${from}&till=${till}`
      + `&history.columns=TRADEDATE,OPEN,HIGH,LOW,CLOSE&start=${start}`;
    const resp = await fetchWithTimeout(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const page = parseIssIndexCandles(await resp.json());
    candles.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return candles;
}

function mergeCandles(existing: Candle[], fresh: Candle[]): Candle[] {
  const byDate = new Map(existing.map((c) => [c.date, c]));
  for (const candle of fresh) byDate.set(candle.date, candle);
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Дописать/заменить бар заданной даты (снапшот недели использует текущее значение ISS). */
export function appendSectorPoint(ticker: string, value: number, date: string): void {
  const cached = candleCache.get(ticker) ?? [];
  const prevClose = cached.find((c) => c.date === date)?.close ?? value;
  const candle: Candle = {
    date, open: prevClose, high: Math.max(prevClose, value), low: Math.min(prevClose, value), close: value, volume: 0,
  };
  candleCache.set(ticker, mergeCandles(cached, [candle]));
}

async function refreshAll(): Promise<void> {
  const tickers = [IMOEX_TICKER, ...SECTOR_WATCHLIST.map((s) => s.moexTicker)];
  for (const ticker of tickers) {
    if (isHostCoolingDown(`${ISS_HISTORY}/${ticker}.json`)) continue;
    try {
      const fresh = await fetchSectorCandles(ticker);
      candleCache.set(ticker, mergeCandles(candleCache.get(ticker) ?? [], fresh));
    } catch (err) {
      console.warn(`Sector candles ${ticker} failed:`, (err as Error).message);
    }
  }
  lastRefreshedAt = Date.now();
}

/** Обновить кеш свечей при необходимости (дедуп параллельных вызовов). */
export function ensureFreshSectorCandles(): Promise<void> {
  if (Date.now() - lastRefreshedAt < PRO_REFRESH_TTL_MS) return Promise.resolve();
  if (!inFlightRefresh) {
    inFlightRefresh = refreshAll().finally(() => { inFlightRefresh = null; });
  }
  return inFlightRefresh;
}

export function getSectorCandles(ticker: string): Candle[] {
  return candleCache.get(ticker) ?? [];
}

/** Адаптер для computeRs6m: тот же 400-дневный ряд. */
export function getSectorSeriesPoints(ticker: string): Array<{ date: string; value: number }> {
  return getSectorCandles(ticker).map((c) => ({ date: c.date, value: c.close }));
}

let memoKey = "";
let memoValue: SectorProSignal | null = null;

/** Pro-сигнал сектора с мемоизацией по последнему бару сектора и IMOEX. */
export function getSectorProSignal(ticker: string): SectorProSignal | null {
  const sector = getSectorCandles(ticker);
  const imoex = getSectorCandles(IMOEX_TICKER);
  const key = `${ticker}|${sector[sector.length - 1]?.date ?? ""}:${sector[sector.length - 1]?.close ?? ""}`
    + `|${imoex[imoex.length - 1]?.date ?? ""}:${imoex[imoex.length - 1]?.close ?? ""}`;
  if (key === memoKey) return memoValue;
  memoKey = key;
  memoValue = computeSectorProSignal(sector, imoex);
  return memoValue;
}

/** Стартовый бэкфилл: ошибка одного тикера не роняет остальные. */
export async function backfillSectorCandles(): Promise<void> {
  await ensureFreshSectorCandles();
  for (const [ticker, candles] of candleCache) {
    console.info(`Sector candles ${ticker}: ${candles.length} bars`);
  }
}
