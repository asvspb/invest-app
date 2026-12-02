/**
 * @fileoverview MOEX sector index data: current value + 200-day history backfill.
 * Series are kept in memory; DB stores only weekly snapshots.
 */

import { fetchWithTimeout, isRecord } from "./http";
import type { SectorSeriesPoint } from "../src/shared/types";
import { SECTOR_WATCHLIST } from "../src/shared/sector-rules";

const ISS_INDEX = "http://iss.moex.com/iss/engines/stock/markets/index/securities";
const ISS_HISTORY = "http://iss.moex.com/iss/history/engines/stock/markets/index/securities";
const HISTORY_DAYS = 200;
const PAGE_SIZE = 100;
export const IMOEX_TICKER = "IMOEX";

const seriesCache = new Map<string, SectorSeriesPoint[]>();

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

interface HistoryPage {
  history?: { columns?: unknown; data?: unknown };
}

function parseHistoryPage(raw: unknown): SectorSeriesPoint[] {
  if (!isRecord(raw) || !isRecord(raw.history)) return [];
  const page = raw as HistoryPage;
  const columns = page.history?.columns;
  const data = page.history?.data;
  if (!Array.isArray(columns) || !Array.isArray(data)) return [];
  const dateIdx = columns.indexOf("TRADEDATE");
  const closeIdx = columns.indexOf("CLOSE");
  if (dateIdx < 0 || closeIdx < 0) return [];

  const points: SectorSeriesPoint[] = [];
  for (const row of data) {
    if (!Array.isArray(row)) continue;
    const date = row[dateIdx];
    const close = row[closeIdx];
    if (typeof date === "string" && typeof close === "number" && Number.isFinite(close)) {
      points.push({ date, value: close });
    }
  }
  return points;
}

/** Full 200-day history, page by page (100 rows each). */
export async function fetchHistory(ticker: string): Promise<SectorSeriesPoint[]> {
  const till = new Date().toLocaleDateString("sv-SE");
  const from = new Date(Date.now() - HISTORY_DAYS * 86_400_000)
    .toLocaleDateString("sv-SE");
  const points: SectorSeriesPoint[] = [];
  for (let start = 0; ; start += PAGE_SIZE) {
    const url =
      `${ISS_HISTORY}/${ticker}.json?from=${from}&till=${till}`
      + `&history.columns=TRADEDATE,CLOSE&start=${start}`;
    const resp = await fetchWithTimeout(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const page = parseHistoryPage(await resp.json());
    points.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  return points;
}

export function setSeries(ticker: string, points: SectorSeriesPoint[]): void {
  seriesCache.set(ticker, points);
}

export function getSeries(ticker: string): SectorSeriesPoint[] {
  return seriesCache.get(ticker) ?? [];
}

/** Append or replace today's point with the current value. */
export function touchSeries(ticker: string, value: number, date: string): void {
  const points = seriesCache.get(ticker) ?? [];
  const existing = points.findIndex((p) => p.date === date);
  if (existing >= 0) points[existing] = { date, value };
  else points.push({ date, value });
  points.sort((a, b) => a.date.localeCompare(b.date));
  seriesCache.set(ticker, points);
}

export const SECTOR_TICKERS = SECTOR_WATCHLIST.map((s) => s.moexTicker);

/** Startup backfill: one request series per ticker, errors isolated. */
export async function backfillSectorHistory(): Promise<void> {
  const tickers = [IMOEX_TICKER, ...SECTOR_TICKERS];
  for (const ticker of tickers) {
    try {
      const points = await fetchHistory(ticker);
      setSeries(ticker, points);
      console.info(`Sector history ${ticker}: ${points.length} points`);
    } catch (err) {
      console.error(`Sector history ${ticker} failed:`, (err as Error).message);
    }
  }
}
