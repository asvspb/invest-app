/**
 * @fileoverview История курсов валют ЦБ РФ (XML_dynamic) с SQLite-кешем
 * cbr_fx_history_daily: бэкфилл/инкремент по TTL, дедуп in-flight, graceful fallback
 * на кеш. Чистые парсер XML и attachFxRates — для режима «₽ (ЦБ)» графика облигации.
 */

import type Database from "better-sqlite3";
import { fetchWithTimeout } from "./http";
import { parseIsoDate, toIsoDate } from "../src/shared/bond-dates";
import type { BondHistoryPoint } from "../src/shared/bond-history";

export const CBR_DYNAMIC_URL = "https://www.cbr.ru/scripts/XML_dynamic.asp";
const CBR_CURRENCY_CODES: Record<string, string> = {
  USD: "R01235", EUR: "R01239", CNY: "R01375", CHF: "R01775", GBP: "R01035", AED: "R01230",
};
const CBR_FX_TTL_MS = 12 * 3_600_000;
const CBR_FX_TIMEOUT_MS = 10_000;
const CBR_FX_LOOKBACK_DAYS = 14;
const CBR_FX_MAX_LAG_DAYS = 14;
const DAY_MS = 86_400_000;

const CBR_FX_DDL = `
CREATE TABLE IF NOT EXISTS cbr_fx_history_daily (
  currency TEXT NOT NULL,
  rate_date TEXT NOT NULL,
  rate REAL NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (currency, rate_date)
);
CREATE INDEX IF NOT EXISTS idx_cbr_fx_history_date
  ON cbr_fx_history_daily (currency, rate_date);
`;

/** Применить DDL истории курсов ЦБ к открытой БД. */
export function ensureCbrFxHistorySchema(db: Database.Database): void {
  db.exec(CBR_FX_DDL);
}

export interface CbrFxRateRow { currency: string; rateDate: string; rate: number }
export type CbrFxFetcher = (url: string, options?: { timeoutMs?: number }) => Promise<Response>;
export type CbrFxNow = () => number;

const defaultFetcher: CbrFxFetcher = (url, options) => fetchWithTimeout(url, options);
const inFlight = new Map<string, Promise<CbrFxRateRow[]>>();

const RECORD_RE = /<Record[^>]*Date="(\d{2})\.(\d{2})\.(\d{4})"[^>]*>([\s\S]*?)<\/Record>/gi;
const NOMINAL_RE = /<Nominal>([^<]+)<\/Nominal>/i;
const VALUE_RE = /<Value>([^<]+)<\/Value>/i;

function parsePositive(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const n = Number(raw.replace(",", ".").trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Чистый разбор XML_dynamic: Дата="DD.MM.YYYY", rate = Value / Nominal, сортировка по дате. */
export function parseCbrDynamicXml(xml: string): Array<{ rateDate: string; rate: number }> {
  const rows: Array<{ rateDate: string; rate: number }> = [];
  const seen = new Set<string>();
  for (const match of xml.matchAll(RECORD_RE)) {
    const dd = match[1], mm = match[2], yyyy = match[3], body = match[4];
    if (dd === undefined || mm === undefined || yyyy === undefined || body === undefined) continue;
    const nominal = parsePositive(NOMINAL_RE.exec(body)?.[1]);
    const value = parsePositive(VALUE_RE.exec(body)?.[1]);
    const rateDate = `${yyyy}-${mm}-${dd}`;
    if (nominal === null || value === null || parseIsoDate(rateDate) === null || seen.has(rateDate)) continue;
    seen.add(rateDate);
    rows.push({ rateDate, rate: value / nominal });
  }
  rows.sort((a, b) => a.rateDate.localeCompare(b.rateDate));
  return rows;
}

function addDaysIso(iso: string, days: number): string {
  const ms = parseIsoDate(iso);
  return ms === null ? iso : toIsoDate(ms + days * DAY_MS);
}

function isoToDdMmYyyy(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

function mskTodayIso(nowMs: number): string {
  return new Date(nowMs).toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

function readRows(db: Database.Database, currency: string): CbrFxRateRow[] {
  const rows = db
    .prepare("SELECT rate_date, rate FROM cbr_fx_history_daily WHERE currency = ? ORDER BY rate_date ASC")
    .all(currency) as Array<{ rate_date: string; rate: number }>;
  return rows.map((row) => ({ currency, rateDate: row.rate_date, rate: row.rate }));
}

function lastFetchedAt(db: Database.Database, currency: string): string | null {
  const row = db
    .prepare("SELECT MAX(fetched_at) AS fetched_at FROM cbr_fx_history_daily WHERE currency = ?")
    .get(currency) as { fetched_at: string | null } | undefined;
  return row?.fetched_at ?? null;
}

function writeRows(
  db: Database.Database,
  currency: string,
  points: Array<{ rateDate: string; rate: number }>,
  fetchedAt: string,
): void {
  if (points.length === 0) return;
  const stmt = db.prepare(
    "INSERT OR REPLACE INTO cbr_fx_history_daily (currency, rate_date, rate, fetched_at) VALUES (?, ?, ?, ?)",
  );
  const writeAll = db.transaction((rows: Array<{ rateDate: string; rate: number }>) => {
    for (const point of rows) stmt.run(currency, point.rateDate, point.rate, fetchedAt);
  });
  writeAll(points);
}

/** Отметка свежести при нуле новых дат (выходной/праздник). */
function touchFetch(db: Database.Database, currency: string, fetchedAt: string): void {
  db.prepare("UPDATE cbr_fx_history_daily SET fetched_at = ? WHERE currency = ?").run(fetchedAt, currency);
}

/** История курсов валюты к рублю с SQLite-кешем; при сбое сети — кеш либо []. */
export async function loadCbrFxHistory(
  db: Database.Database,
  currency: string,
  fromDate: string,
  refresh = false,
  fetcher: CbrFxFetcher = defaultFetcher,
  now: CbrFxNow = Date.now,
): Promise<CbrFxRateRow[]> {
  const cur = currency.trim().toUpperCase();
  const code = CBR_CURRENCY_CODES[cur];
  if (code === undefined || parseIsoDate(fromDate) === null) return [];
  const running = inFlight.get(cur);
  if (running !== undefined) return running;
  const task = loadWithCache(db, cur, code, fromDate, refresh, fetcher, now)
    .finally(() => inFlight.delete(cur));
  inFlight.set(cur, task);
  return task;
}

async function loadWithCache(
  db: Database.Database,
  currency: string,
  code: string,
  fromDate: string,
  refresh: boolean,
  fetcher: CbrFxFetcher,
  now: CbrFxNow,
): Promise<CbrFxRateRow[]> {
  const nowMs = now();
  const cached = readRows(db, currency);
  const minDate = cached[0]?.rateDate ?? null;
  const maxDate = cached[cached.length - 1]?.rateDate ?? null;
  const neededFrom = addDaysIso(fromDate, -CBR_FX_LOOKBACK_DAYS);
  const till = mskTodayIso(nowMs);
  // Покрытие проверяем по fromDate: ЦБ не публикует курсы на выходные/праздники,
  // поэтому minDate может быть > neededFrom даже при полном кеше (иначе пробивали TTL).
  const needBackfill = minDate === null || minDate > fromDate;
  const fetchedAt = lastFetchedAt(db, currency);
  const stale = fetchedAt === null || nowMs - Date.parse(fetchedAt) >= CBR_FX_TTL_MS;
  const needIncremental = !needBackfill && maxDate !== null && maxDate < till && (refresh || stale);
  if (!needBackfill && !needIncremental) return cached;
  const from = needBackfill ? neededFrom : addDaysIso(maxDate as string, 1);
  if (from > till) return cached;
  try {
    const url = `${CBR_DYNAMIC_URL}?date_req1=${isoToDdMmYyyy(from)}&date_req2=${isoToDdMmYyyy(till)}`
      + `&VAL_NM_RQ=${code}`;
    const resp = await fetcher(url, { timeoutMs: CBR_FX_TIMEOUT_MS });
    if (!resp.ok) throw new Error(`CBR dynamic HTTP ${resp.status}`);
    const points = parseCbrDynamicXml(await resp.text());
    const fetchedNow = new Date(nowMs).toISOString();
    writeRows(db, currency, points, fetchedNow);
    if (points.length === 0 && cached.length > 0) touchFetch(db, currency, fetchedNow);
    return readRows(db, currency);
  } catch (err) {
    console.warn(`CBR FX history (${currency}) failed:`, (err as Error).message);
    return cached;
  }
}

/**
 * Присоединение курса ЦБ к точкам истории (два указателя, O(N+M)):
 * последний курс с rateDate <= даты точки; лаг > 14 дней → null.
 */
export function attachFxRates(points: BondHistoryPoint[], fxRows: CbrFxRateRow[]): BondHistoryPoint[] {
  if (fxRows.length === 0) return points.map((point) => ({ ...point, fxRate: null }));
  const result: BondHistoryPoint[] = [];
  let index = -1;
  for (const point of points) {
    const pointMs = parseIsoDate(point.date);
    while (index + 1 < fxRows.length && (fxRows[index + 1]?.rateDate ?? "") <= point.date) index += 1;
    const row = index >= 0 ? fxRows[index] : undefined;
    const rowMs = row ? parseIsoDate(row.rateDate) : null;
    const lagOk = row !== undefined && rowMs !== null && pointMs !== null
      && Math.round((pointMs - rowMs) / DAY_MS) <= CBR_FX_MAX_LAG_DAYS;
    result.push({ ...point, fxRate: lagOk && row ? row.rate : null });
  }
  return result;
}

/** Тестовый сброс in-flight (без перезагрузки процесса). */
export function resetCbrFxCaches(): void {
  inFlight.clear();
}
