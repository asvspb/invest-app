/**
 * @fileoverview Daily market history loader for the portfolio engine (TD-22,
 * spec-portfolio-iter2 §2). Fetches MOEX ISS total-return indices and CBR USD/gold
 * prices into market_history_daily; failures are logged per series, never fatal.
 */

import { getDb } from "./db";
import { fetchWithTimeout, isRecord } from "./http";
import type { AssetClassId } from "../src/shared/advisor-types";

export interface HistoryRow {
  series_id: string;
  trade_date: string;
  close: number;
}

interface SeriesPoint { trade_date: string; close: number }

const ISS_HISTORY = "http://iss.moex.com/iss/history/engines/stock/markets/index/securities";
const CBR_USD_URL = "https://www.cbr.ru/scripts/XML_dynamic.asp";
const CBR_METALS_URL = "https://www.cbr.ru/scripts/XML_metall.asp";
const USD_VAL_NM_RQ = "R01235";
const GOLD_CODE = "1";
const PAGE_SIZE = 100;
const MAX_PAGES = 50;
const HISTORY_YEARS = 5;
const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MS_PER_DAY = 86_400_000;

export type StoredSeriesId = Exclude<AssetClassId, "bank_deposits">;

const SERIES: Array<{ id: StoredSeriesId; source: string; ticker?: string; kind: "iss" | "usd" | "gold" }> = [
  { id: "money_market", source: "moex_iss", ticker: "RUSFARIND", kind: "iss" },
  { id: "ofz_pd_ladder", source: "moex_iss", ticker: "RGBITR", kind: "iss" },
  // RUCBITR (broad CBI TR) stops publishing on 2023-05-31; RUCBITR1Y is the live
  // total-return proxy (all ratings, duration ≤ 1 year vs the plan's ≤ 3 years).
  { id: "corporate_bonds", source: "moex_iss", ticker: "RUCBITR1Y", kind: "iss" },
  { id: "index_equities", source: "moex_iss", ticker: "MCFTR", kind: "iss" },
  { id: "replacement_bonds", source: "cbr", kind: "usd" },
  { id: "gold", source: "cbr", kind: "gold" },
];

function mskDate(offsetDays = 0): string {
  return new Date(Date.now() + offsetDays * MS_PER_DAY)
    .toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

function toCbrRequestDate(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

function fromCbrDate(value: string): string | null {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value);
  if (!match) return null;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

function parseIssHistory(raw: unknown): SeriesPoint[] {
  if (!isRecord(raw) || !isRecord(raw.history)) return [];
  const { columns, data } = raw.history;
  if (!Array.isArray(columns) || !Array.isArray(data)) return [];
  const dateIndex = columns.indexOf("TRADEDATE");
  const closeIndex = columns.indexOf("CLOSE");
  if (dateIndex < 0 || closeIndex < 0) return [];
  const points: SeriesPoint[] = [];
  for (const row of data) {
    if (!Array.isArray(row)) continue;
    const tradeDate = row[dateIndex];
    const close = row[closeIndex];
    if (typeof tradeDate === "string" && typeof close === "number") {
      points.push({ trade_date: tradeDate, close });
    }
  }
  return points;
}

const CBR_RECORD = /<Record Date="(\d{2}\.\d{2}\.\d{4})"[^>]*>([\s\S]*?)<\/Record>/g;

function parseCbrUsd(xml: string): SeriesPoint[] {
  const points: SeriesPoint[] = [];
  for (const match of xml.matchAll(CBR_RECORD)) {
    const date = fromCbrDate(match[1] ?? "");
    const body = match[2] ?? "";
    const value = /<Value>([\d.,]+)<\/Value>/.exec(body)?.[1];
    const nominal = /<Nominal>([\d.,]+)<\/Nominal>/.exec(body)?.[1] ?? "1";
    if (!date || !value) continue;
    const close = Number(value.replace(",", ".")) / Number(nominal.replace(",", "."));
    if (Number.isFinite(close) && close > 0) points.push({ trade_date: date, close });
  }
  return points;
}

function parseCbrGold(xml: string): SeriesPoint[] {
  const points: SeriesPoint[] = [];
  for (const match of xml.matchAll(CBR_RECORD)) {
    const code = /Code="(\d+)"/.exec(match[0])?.[1];
    if (code !== GOLD_CODE) continue;
    const date = fromCbrDate(match[1] ?? "");
    const buy = /<Buy>([\d.,]+)<\/Buy>/.exec(match[2] ?? "")?.[1];
    if (!date || !buy) continue;
    const close = Number(buy.replace(",", "."));    if (Number.isFinite(close) && close > 0) points.push({ trade_date: date, close });
  }
  return points;
}

async function fetchIssSeries(ticker: string, from: string, till: string): Promise<SeriesPoint[]> {
  const points: SeriesPoint[] = [];
  for (let start = 0; start < PAGE_SIZE * MAX_PAGES; start += PAGE_SIZE) {
    const url = `${ISS_HISTORY}/${ticker}.json?from=${from}&till=${till}`
      + `&history.columns=TRADEDATE,CLOSE&iss.meta=off&start=${start}`;
    const response = await fetchWithTimeout(url);
    if (!response.ok) throw new Error(`${ticker}: HTTP ${response.status}`);
    const page = parseIssHistory(await response.json());
    points.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return points;
}

async function fetchCbrSeries(kind: "usd" | "gold", from: string, till: string): Promise<SeriesPoint[]> {
  const base = kind === "usd" ? CBR_USD_URL : CBR_METALS_URL;
  const code = kind === "usd" ? `&VAL_NM_RQ=${USD_VAL_NM_RQ}` : "";
  const url = `${base}?date_req1=${toCbrRequestDate(from)}&date_req2=${toCbrRequestDate(till)}${code}`;
  const response = await fetchWithTimeout(url);
  if (!response.ok) throw new Error(`${kind}: HTTP ${response.status}`);
  const xml = await response.text();
  return kind === "usd" ? parseCbrUsd(xml) : parseCbrGold(xml);
}

function nextFromDate(seriesId: StoredSeriesId): string | null {
  const row = getDb()
    .prepare("SELECT MAX(trade_date) AS last FROM market_history_daily WHERE series_id = ?")
    .get(seriesId) as { last: string | null } | undefined;
  if (!row?.last) return null;
  return new Date(Date.parse(`${row.last}T00:00:00Z`) + MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

function storeSeries(seriesId: StoredSeriesId, source: string, points: SeriesPoint[]): void {
  if (points.length === 0) return;
  const fetchedAt = new Date().toISOString();
  const insert = getDb().prepare(
    "INSERT OR REPLACE INTO market_history_daily"
    + " (series_id, trade_date, close, source, fetched_at) VALUES (?, ?, ?, ?, ?)",
  );
  const write = getDb().transaction((rows: SeriesPoint[]) => {
    for (const row of rows) insert.run(seriesId, row.trade_date, row.close, source, fetchedAt);
  });
  write(points);
}

async function refreshSeries(series: (typeof SERIES)[number], full: boolean): Promise<void> {
  const start = full ? null : nextFromDate(series.id);
  const from = start ?? mskDate(-Math.round(HISTORY_YEARS * 365.25));
  const till = mskDate();
  if (from > till) return;
  const points = series.kind === "iss"
    ? await fetchIssSeries(series.ticker ?? "", from, till)
    : await fetchCbrSeries(series.kind, from, till);
  storeSeries(series.id, series.source, points);
}

let refreshPromise: Promise<RefreshResult> | null = null;

export interface RefreshResult {
  /** Series ids that failed in this refresh (empty when every series succeeded). */
  failed: StoredSeriesId[];
}

/** Incremental refresh with in-flight dedup; per-series failures are reported, not thrown. */
export function refreshMarketHistory(options: { full?: boolean } = {}): Promise<RefreshResult> {
  if (refreshPromise) return refreshPromise;
  const run = Promise.all(SERIES.map(async (series) => {
    try {
      await refreshSeries(series, options.full ?? false);
      return null;
    } catch (error) {
      console.error(`market-history: ${series.id} refresh failed`, (error as Error).message);
      return series.id;
    }
  })).then((ids) => ({
    failed: ids.filter((id): id is StoredSeriesId => id !== null),
  }));
  refreshPromise = run.finally(() => { refreshPromise = null; });
  return refreshPromise;
}

export function readHistoryRows(): HistoryRow[] {
  return getDb()
    .prepare(
      "SELECT series_id, trade_date, close FROM market_history_daily"
      + " ORDER BY series_id, trade_date",
    )
    .all() as HistoryRow[];
}

/** Daily background load after listen; unref keeps tsx watch restartable. */
export function startMarketHistory(): void {
  void refreshMarketHistory();
  const timer = setInterval(() => { void refreshMarketHistory(); }, REFRESH_INTERVAL_MS);
  timer.unref();
}

/** Series ids stored in SQLite (bank_deposits is derived, never fetched). */
export const STORED_SERIES_IDS: StoredSeriesId[] = SERIES.map((series) => series.id);
