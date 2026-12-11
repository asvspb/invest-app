/**
 * @fileoverview MOEX ISS daily candles for the chart feed: indices (IMOEX, RGBI)
 * and TQBR shares. Incremental — the ISS history query starts at the stored
 * last trade date.
 */

import { fetchWithTimeout, isRecord } from "./http";
import type { DailyCandle } from "../src/shared/candles-aggregate";

export const MOEX_INDEX_TICKERS = ["IMOEX", "RGBI"] as const;
export type MoexIndexTicker = (typeof MOEX_INDEX_TICKERS)[number];

/** TQBR shares: ticker format `<SECID>.TQBR`, e.g. `SBER.TQBR`. */
export const TQBR_BOARD = "TQBR";
const SECID_PATTERN = /^[A-Z0-9]{1,12}$/;

const ISS_HISTORY = "http://iss.moex.com/iss/history";
const PAGE_SIZE = 100;
const MS_PER_DAY = 86_400_000;
const HISTORY_COLUMNS = "TRADEDATE,OPEN,HIGH,LOW,CLOSE,VOLUME";

export function isMoexIndexTicker(ticker: string): ticker is MoexIndexTicker {
  return (MOEX_INDEX_TICKERS as readonly string[]).includes(ticker);
}

export function isTqbrTicker(ticker: string): boolean {
  const [secid, board] = ticker.split(".");
  return board === TQBR_BOARD && !!secid && SECID_PATTERN.test(secid);
}

function historyUrl(ticker: string, from: string, till: string, start: number): string {
  const path = isMoexIndexTicker(ticker)
    ? `${ISS_HISTORY}/engines/stock/markets/index/securities/${ticker}.json`
    : `${ISS_HISTORY}/engines/stock/markets/shares/boards/${TQBR_BOARD}/securities/${ticker.split(".")[0]}.json`;
  return `${path}?from=${from}&till=${till}`
    + `&history.columns=${HISTORY_COLUMNS}&iss.meta=off&start=${start}`;
}

/** Parse one ISS history page into candles (VOLUME may be null → undefined). */
export function parseIssHistory(raw: unknown): DailyCandle[] {
  if (!isRecord(raw) || !isRecord(raw.history)) return [];
  const { columns, data } = raw.history;
  if (!Array.isArray(columns) || !Array.isArray(data)) return [];
  const idx = {
    date: columns.indexOf("TRADEDATE"),
    open: columns.indexOf("OPEN"),
    high: columns.indexOf("HIGH"),
    low: columns.indexOf("LOW"),
    close: columns.indexOf("CLOSE"),
    volume: columns.indexOf("VOLUME"),
  };
  if (idx.date < 0 || idx.open < 0 || idx.high < 0 || idx.low < 0 || idx.close < 0) return [];
  const candles: DailyCandle[] = [];
  for (const row of data) {
    if (!Array.isArray(row)) continue;
    const date = row[idx.date];
    const open = row[idx.open];
    const high = row[idx.high];
    const low = row[idx.low];
    const close = row[idx.close];
    if (typeof date !== "string") continue;
    if (typeof open !== "number" || typeof high !== "number") continue;
    if (typeof low !== "number" || typeof close !== "number") continue;
    const candle: DailyCandle = { date, open, high, low, close };
    const volume = idx.volume >= 0 ? row[idx.volume] : undefined;
    if (typeof volume === "number" && Number.isFinite(volume)) candle.volume = volume;
    candles.push(candle);
  }
  return candles;
}

/** First day to request: the day after the stored last trade date. */
export function incrementalFrom(lastTradeDate: string | null, fallbackDays: number): string {
  if (!lastTradeDate) {
    return new Date(Date.now() - fallbackDays * MS_PER_DAY).toISOString().slice(0, 10);
  }
  const parsed = Date.parse(`${lastTradeDate}T00:00:00Z`);
  if (Number.isNaN(parsed)) {
    return new Date(Date.now() - fallbackDays * MS_PER_DAY).toISOString().slice(0, 10);
  }
  return new Date(parsed + MS_PER_DAY).toISOString().slice(0, 10);
}

/** Daily candles from MOEX ISS, paginated, starting at `from`. */
export async function fetchMoexDaily(
  ticker: string,
  from: string,
): Promise<DailyCandle[]> {
  const till = new Date().toISOString().slice(0, 10);
  const candles: DailyCandle[] = [];
  for (let start = 0; ; start += PAGE_SIZE) {
    const url = historyUrl(ticker, from, till, start);
    const resp = await fetchWithTimeout(url);
    if (!resp.ok) throw new Error(`MOEX ISS HTTP ${resp.status}`);
    const page = parseIssHistory(await resp.json());
    candles.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  candles.sort((a, b) => a.date.localeCompare(b.date));
  return candles;
}
