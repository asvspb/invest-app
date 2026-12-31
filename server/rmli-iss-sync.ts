/**
 * @fileoverview Инкрементальная синхронизация 5 рядов MOEX ISS в rmli_iss_daily
 * (RUSFARCNY, RVI, IMOEXF, YIELD:RUCBTRAA3YNS, YIELD:RUGBITR3Y): пагинация по
 * rawCount/MAX_PAGES, in-flight dedup; 0 записей в chart_candles_daily (TD-49).
 */

import type Database from "better-sqlite3";
import { fetchWithTimeout } from "./http";
import { upsertIssDailyBatch } from "./rmli-schema";

const ISS_BASE = "http://iss.moex.com/iss/history";
const PAGE_SIZE = 100;
const MAX_PAGES = 40;
const HISTORY_START = "2018-01-01";
const DAY_MS = 86_400_000;
/** Репо-ставка юаня в дефиците 2024 пробивала 100% годовых: допуск [-5..300]. */
const RUSFAR_MIN = -5;
const RUSFAR_MAX = 300;

export interface RmliIssSeriesDef {
  id: string;
  /** Путь истории ISS после /iss/history (без .json). */
  path: string;
  column: "CLOSE" | "YIELD";
  source: string;
  isRepoRate: boolean;
}

/** Реестр 5 синхронизируемых рядов (docs/ai/spec-rmli-stage4.md §2.2). */
export const RMLI_ISS_SERIES: readonly RmliIssSeriesDef[] = [
  { id: "RUSFARCNY", path: "engines/stock/markets/index/securities/RUSFARCNY", column: "CLOSE", source: "moex_iss:RUSFARCNY", isRepoRate: true },
  { id: "RVI", path: "engines/stock/markets/index/securities/RVI", column: "CLOSE", source: "moex_iss:RVI", isRepoRate: false },
  { id: "IMOEXF", path: "engines/futures/markets/forts/securities/IMOEXF", column: "CLOSE", source: "moex_iss:IMOEXF", isRepoRate: false },
  { id: "YIELD:RUCBTRAA3YNS", path: "engines/stock/markets/index/securities/RUCBTRAA3YNS", column: "YIELD", source: "moex_iss:YIELD:RUCBTRAA3YNS", isRepoRate: false },
  { id: "YIELD:RUGBITR3Y", path: "engines/stock/markets/index/securities/RUGBITR3Y", column: "YIELD", source: "moex_iss:YIELD:RUGBITR3Y", isRepoRate: false },
];

interface IssHistoryTable {
  columns?: unknown;
  data?: unknown;
}

/** Живой ISS (?iss.only=history) оборачивает таблицу в { history: {...} }. */
function historyTableOf(raw: unknown): IssHistoryTable {
  if (typeof raw === "object" && raw !== null) {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.history === "object" && obj.history !== null) return obj.history as IssHistoryTable;
  }
  return (typeof raw === "object" && raw !== null ? raw : {}) as IssHistoryTable;
}

/** Результат разбора одной страницы ISS: валидные точки + сырая длина страницы. */
export interface IssParsedPage {
  points: Array<{ date: string; value: number }>;
  rawCount: number;
}

/**
 * Разбор одной страницы истории ISS: читает TRADEDATE и запрошенную колонку
 * (обёртка { history: {...} } или плоская таблица); отбрасывает null / NaN /
 * не-конечные / <= 0. allowNonPositive — для репо-ставки RUSFARCNY
 * (теоретически 0 и краткосрочно отрицательная): допуск [-5..300].
 * rawCount — длина сырой страницы ДО фильтрации: пагинация останавливается
 * по нему (страница без YIELD — это не конец истории).
 */
export function parseIssHistoryPage(
  raw: unknown,
  columnName: string,
  allowNonPositive = false,
): IssParsedPage {
  const table = historyTableOf(raw);
  const columns = Array.isArray(table.columns) ? table.columns as unknown[] : [];
  const rows = Array.isArray(table.data) ? table.data as unknown[] : [];
  const dateIdx = columns.indexOf("TRADEDATE");
  const colIdx = columns.indexOf(columnName);
  const out: Array<{ date: string; value: number }> = [];
  if (dateIdx < 0 || colIdx < 0) return { points: out, rawCount: rows.length };
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const date = row[dateIdx];
    const value = row[colIdx];
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    if (!allowNonPositive && value <= 0) continue;
    if (allowNonPositive && (value < RUSFAR_MIN || value > RUSFAR_MAX)) continue;
    out.push({ date, value });
  }
  return { points: out, rawCount: rows.length };
}

/** Обёртка обратной совместимости: только валидные точки страницы. */
export function parseIssHistoryColumn(
  raw: unknown,
  columnName: string,
  allowNonPositive = false,
): Array<{ date: string; value: number }> {
  return parseIssHistoryPage(raw, columnName, allowNonPositive).points;
}

export interface RmliIssSyncOptions {
  full?: boolean;
  fetcher?: typeof fetchWithTimeout;
}

export interface RmliIssSyncResult {
  synced: Record<string, number>;
  failed: string[];
}

/** In-flight дедупликация: параллельные вызовы на одной БД разделяют один промис. */
const inFlight = new WeakMap<Database.Database, Promise<RmliIssSyncResult>>();

function nextDayIso(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
}

/** Максимум trade_date конкретного ряда: упавший ряд добирается без {full:true}. */
function maxTradeDate(db: Database.Database, seriesId: string): string | null {
  const row = db
    .prepare("SELECT MAX(trade_date) AS maxDate FROM rmli_iss_daily WHERE series_id = ?")
    .get(seriesId) as { maxDate: string | null };
  return row.maxDate;
}

/** Пагинация истории ISS: from-фильтр + start = 0, 100, … до неполной страницы / MAX_PAGES. */
async function fetchAllPages(
  def: RmliIssSeriesDef,
  startFrom: string,
  fetcher: typeof fetchWithTimeout,
): Promise<Array<{ date: string; value: number }>> {
  const all: Array<{ date: string; value: number }> = [];
  for (let page = 0, start = 0; page < MAX_PAGES; page += 1, start += PAGE_SIZE) {
    const url = `${ISS_BASE}/${def.path}.json?from=${startFrom}&iss.meta=off&iss.only=history&start=${start}`;
    const resp = await fetcher(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${def.id} (start=${start})`);
    const { points, rawCount } = parseIssHistoryPage(await resp.json(), def.column, def.isRepoRate);
    all.push(...points);
    // Стоп строго по сырой длине страницы: страница без валидных YIELD/CLOSE — не конец истории.
    if (rawCount < PAGE_SIZE) return all;
  }
  return all;
}

async function syncSeries(
  db: Database.Database,
  def: RmliIssSeriesDef,
  startFrom: string,
  fetcher: typeof fetchWithTimeout,
): Promise<number> {
  const points = await fetchAllPages(def, startFrom, fetcher);
  const fresh = points.filter((p) => p.date >= startFrom);
  if (fresh.length > 0) upsertIssDailyBatch(db, def.id, def.source, fresh);
  return fresh.length;
}

async function runSync(db: Database.Database, options: RmliIssSyncOptions): Promise<RmliIssSyncResult> {
  const fetcher = options.fetcher ?? fetchWithTimeout;
  const synced: Record<string, number> = {};
  const failed: string[] = [];
  for (const def of RMLI_ISS_SERIES) {
    // Старт догрузки — по каждому ряду отдельно: сбой одного тикера не блокирует
    // его же последующее добирание без {full:true}.
    const startFrom = options.full === true ? HISTORY_START : (() => {
      const max = maxTradeDate(db, def.id);
      return max === null ? HISTORY_START : nextDayIso(max);
    })();
    try {
      synced[def.id] = await syncSeries(db, def, startFrom, fetcher);
    } catch (err) {
      console.warn(`[rmli-iss-sync] ${def.id} failed:`, (err as Error).message);
      failed.push(def.id);
    }
  }
  return { synced, failed };
}

/**
 * Инкрементальная загрузка: от MAX(trade_date)+1 дня (или HISTORY_START при
 * full / пустой таблице). Один недоступный тикер не роняет остальные.
 */
export function refreshRmliIssSeries(
  db: Database.Database,
  options: RmliIssSyncOptions = {},
): Promise<RmliIssSyncResult> {
  const existing = inFlight.get(db);
  if (existing !== undefined) return existing;
  const promise = runSync(db, options).finally(() => inFlight.delete(db));
  inFlight.set(db, promise);
  return promise;
}
