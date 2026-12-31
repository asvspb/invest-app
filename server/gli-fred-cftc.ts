/**
 * @fileoverview GLI Этап G1B: бесключевая инкрементальная синхронизация винтажей
 * золота из FRED Public CSV (fredgraph.csv, 0 API-ключей) и CFTC Public
 * Reporting (Socrata JSON, контракт 088691) в macro_vintage_obs. Строгие
 * барьеры available_at (0 look-ahead): FRED +1..+2 дня, CFTC — суббота.
 * docs/ai/spec-gli-stage1.md §3.2. 0 записей в chart_candles_daily (TD-49).
 */

import type Database from "better-sqlite3";
import { fetchWithTimeout } from "./http";
import { listVintageCoverage, upsertVintageBatch } from "./rmli-schema";
import type { VintageObservation } from "../src/shared/rmli-types";

const FRED_BASE = "https://fred.stlouisfed.org/graph/fredgraph.csv";
const CFTC_BASE = "https://publicreporting.cftc.gov/resource/72hh-3qpy.json";
const FRED_START_DEFAULT = "2007-01-01";
const FETCH_TIMEOUT_MS = 15_000;
const POLITENESS_GAP_MS = 1_200;
const CFTC_LIMIT = 2000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/**
 * 17 рядов контура GLI (docs/ai/spec-gli-stage1.md §3.1): FRED Public CSV (11),
 * CFTC Socrata (3), ручные/квартальные винтажи золота (3 — поддержка Этапа G2+).
 * SSOT реестра: rmli-routes реэкспортирует, gli-forecast использует для флага synced.
 */
export const GLI_VINTAGE_SERIES_IDS: readonly string[] = [
  "fred_dfii10", "fred_t10yie", "fred_dgs2", "fred_dgs10", "fred_vixcls",
  "fred_sofr", "fred_walcl", "fred_wtregen", "fred_rrpontsyd", "fred_dexchus", "fred_dexjpus",
  "cftc_gold_oi", "cftc_gold_mm_net", "cftc_gold_prod_net",
  "wgc_cb_tonnes", "gld_holdings_tonnes", "sge_premium_usd",
];

export type GliSyncFetcher = typeof fetchWithTimeout;

export interface GliSyncOptions {
  full?: boolean;
  fetcher?: GliSyncFetcher;
  gapMs?: number;
}

export interface GliSyncResult {
  synced: Record<string, number>;
  failed: string[];
}

interface GliFredSeriesDef {
  id: string;
  fredId: string;
  /** Недельные балансы ФРС H.4.1: available_at = obsDate + 2 дня (пятница). */
  weekly: boolean;
}

/** 11 FRED-рядов контура GLI (п.3.1 ТЗ): дневные + недельные H.4.1. */
export const FRED_GLI_SERIES: readonly GliFredSeriesDef[] = [
  { id: "fred_dfii10", fredId: "DFII10", weekly: false },
  { id: "fred_t10yie", fredId: "T10YIE", weekly: false },
  { id: "fred_dgs2", fredId: "DGS2", weekly: false },
  { id: "fred_dgs10", fredId: "DGS10", weekly: false },
  { id: "fred_vixcls", fredId: "VIXCLS", weekly: false },
  { id: "fred_sofr", fredId: "SOFR", weekly: false },
  { id: "fred_walcl", fredId: "WALCL", weekly: true },
  { id: "fred_wtregen", fredId: "WTREGEN", weekly: true },
  { id: "fred_rrpontsyd", fredId: "RRPONTSYD", weekly: false },
  { id: "fred_dexchus", fredId: "DEXCHUS", weekly: false },
  { id: "fred_dexjpus", fredId: "DEXJPUS", weekly: false },
];

export function addDaysIso(dateIso: string, days: number): string {
  return new Date(Date.parse(`${dateIso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Пятница ISO-недели, содержащей obsDate (барьер CFTC: отчёт пт → суббота).
 *  Выходные (сб/вс) безопасно мапятся на прошедшую пятницу той же недели. */
export function fridayOfIsoWeek(obsDate: string): string {
  const day = new Date(`${obsDate}T00:00:00Z`).getUTCDay();
  if (day === 6) return addDaysIso(obsDate, -1); // суббота → вчера (пятница)
  if (day === 0) return addDaysIso(obsDate, -2); // воскресенье → позавчера
  return addDaysIso(obsDate, (5 - day + 7) % 7);
}

/**
 * Парсер живого формата fredgraph.csv (GL-T8): заголовок observation_date|DATE
 * (регистронезависимо); праздники `2026-12-25,` и `2026-12-25,.` пропускаются
 * без интерполяции; HTML challenge/ошибка бросает исключение.
 */
export function parseFredCsv(csv: string): Array<{ obsDate: string; value: number }> {
  const trimmed = csv.trim();
  if (trimmed.startsWith("<")) throw new Error("fredgraph: HTML challenge/error вместо CSV");
  const lines = trimmed.split("\n");
  const header = lines[0] ?? "";
  if (!/^observation_date|^date/i.test(header)) throw new Error(`fredgraph: неизвестный заголовок: ${header.slice(0, 60)}`);
  const out: Array<{ obsDate: string; value: number }> = [];
  for (let i = 1; i < lines.length; i += 1) {
    const comma = lines[i]!.indexOf(",");
    if (comma <= 0) continue;
    const obsDate = lines[i]!.slice(0, comma);
    const raw = lines[i]!.slice(comma + 1).trim();
    if (!ISO_DATE_RE.test(obsDate) || raw === "" || raw === ".") continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    out.push({ obsDate, value });
  }
  return out;
}

function fredVintageRows(
  def: GliFredSeriesDef,
  points: Array<{ obsDate: string; value: number }>,
): VintageObservation[] {
  return points.map((p) => {
    const pubDate = addDaysIso(p.obsDate, 1);
    const availableAt = def.weekly ? addDaysIso(p.obsDate, 2) : pubDate;
    return {
      seriesId: def.id, obsDate: p.obsDate, pubDate, availableAt,
      revisionSeq: 0, value: p.value, source: "fred_public_csv",
    };
  });
}

/** Загрузка одного FRED-ряда: инкрементальный cosd от MAX(obs_date). */
export async function syncFredGliSeries(
  db: Database.Database,
  def: GliFredSeriesDef,
  startFrom: string,
  fetcher: GliSyncFetcher,
): Promise<number> {
  const url = `${FRED_BASE}?id=${def.fredId}&cosd=${startFrom}`;
  const resp = await fetcher(url, { timeoutMs: FETCH_TIMEOUT_MS });
  if (!resp.ok) throw new Error(`fredgraph HTTP ${resp.status} для ${def.fredId}`);
  const rows = fredVintageRows(def, parseFredCsv(await resp.text()));
  if (rows.length > 0) upsertVintageBatch(db, rows);
  return rows.length;
}

interface GliCftcParsedRow {
  obsDate: string;
  oi: number;
  mmNet: number;
  prodNet: number;
}

function num(row: Record<string, unknown>, key: string, fallbackKey?: string): number {
  const raw = row[key] ?? (fallbackKey !== undefined ? row[fallbackKey] : undefined);
  const v = Number(raw);
  return Number.isFinite(v) ? v : NaN;
}

/**
 * Парсер живого ответа Socrata (GL-T9): все числа — строки; дата
 * `2026-12-15T00:00:00.000` → slice(0,10); у prod_merc нет суффикса `_all`
 * (fallback на `*_all`).
 */
export function parseCftcGoldJson(raw: unknown): GliCftcParsedRow[] {
  if (!Array.isArray(raw)) throw new Error("cftc socrata: ожидается JSON-массив");
  const out: GliCftcParsedRow[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) continue;
    const row = entry as Record<string, unknown>;
    const rawDate = String(row.report_date_as_yyyy_mm_dd ?? "");
    const obsDate = rawDate.slice(0, 10);
    if (!ISO_DATE_RE.test(obsDate)) continue;
    const oi = num(row, "open_interest_all");
    if (!(oi > 0)) continue;
    const mmLong = num(row, "m_money_positions_long_all");
    const mmShort = num(row, "m_money_positions_short_all");
    const prodLong = num(row, "prod_merc_positions_long", "prod_merc_positions_long_all");
    const prodShort = num(row, "prod_merc_positions_short", "prod_merc_positions_short_all");
    if (![mmLong, mmShort, prodLong, prodShort].every(Number.isFinite)) continue;
    out.push({ obsDate, oi, mmNet: mmLong - mmShort, prodNet: prodLong - prodShort });
  }
  return out;
}

function cftcVintageRows(parsed: GliCftcParsedRow[]): VintageObservation[] {
  const rows: VintageObservation[] = [];
  for (const p of parsed) {
    const friday = fridayOfIsoWeek(p.obsDate);
    const pubDate = friday;
    const availableAt = addDaysIso(friday, 1); // суббота: ни один бар пн–пт не видит отчёт
    rows.push(
      { seriesId: "cftc_gold_oi", obsDate: p.obsDate, pubDate, availableAt, revisionSeq: 0, value: p.oi, source: "cftc_socrata" },
      { seriesId: "cftc_gold_mm_net", obsDate: p.obsDate, pubDate, availableAt, revisionSeq: 0, value: p.mmNet, source: "cftc_socrata" },
      { seriesId: "cftc_gold_prod_net", obsDate: p.obsDate, pubDate, availableAt, revisionSeq: 0, value: p.prodNet, source: "cftc_socrata" },
    );
  }
  return rows;
}

/** Загрузка CFTC Disaggregated Futures (золото 088691): инкрементальный $where. */
export async function syncCftcGoldSeries(
  db: Database.Database,
  startFrom: string,
  fetcher: GliSyncFetcher,
): Promise<number> {
  const url = `${CFTC_BASE}?cftc_contract_market_code=088691&$where=report_date_as_yyyy_mm_dd>='${startFrom}'&$order=report_date_as_yyyy_mm_dd%20ASC&$limit=${CFTC_LIMIT}`;
  const resp = await fetcher(url, { timeoutMs: FETCH_TIMEOUT_MS });
  if (!resp.ok) throw new Error(`cftc socrata HTTP ${resp.status}`);
  const rows = cftcVintageRows(parseCftcGoldJson(await resp.json()));
  if (rows.length > 0) upsertVintageBatch(db, rows);
  return rows.length;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function runGliSync(db: Database.Database, options: GliSyncOptions): Promise<GliSyncResult> {
  const fetcher = options.fetcher ?? fetchWithTimeout;
  const gapMs = options.gapMs ?? POLITENESS_GAP_MS;
  const coverage = new Map(listVintageCoverage(db).map((c) => [c.seriesId, c.lastObsDate]));
  const synced: Record<string, number> = {};
  const failed: string[] = [];
  for (const def of FRED_GLI_SERIES) {
    const startFrom = !options.full && coverage.get(def.id) ? coverage.get(def.id)! : FRED_START_DEFAULT;
    try {
      synced[def.id] = await syncFredGliSeries(db, def, startFrom, fetcher);
    } catch (err) {
      console.warn(`gli sync ${def.id} failed:`, (err as Error).message);
      failed.push(def.id);
    }
    await sleep(gapMs);
  }
  try {
    const startFrom = !options.full && coverage.get("cftc_gold_mm_net") ? coverage.get("cftc_gold_mm_net")! : FRED_START_DEFAULT;
    const n = await syncCftcGoldSeries(db, startFrom, fetcher);
    synced.cftc_gold_oi = n;
    synced.cftc_gold_mm_net = n;
    synced.cftc_gold_prod_net = n;
  } catch (err) {
    console.warn("gli sync cftc_gold_* failed:", (err as Error).message);
    failed.push("cftc_gold_oi", "cftc_gold_mm_net", "cftc_gold_prod_net");
  }
  return { synced, failed };
}

const inFlight = new WeakMap<Database.Database, Promise<GliSyncResult>>();

/** Координатор синка GLI-винтажей: in-flight дедупликация по инстансу db. */
export function refreshGliVintages(db: Database.Database, options: GliSyncOptions = {}): Promise<GliSyncResult> {
  const existing = inFlight.get(db);
  if (existing) return existing;
  const promise = runGliSync(db, options).finally(() => inFlight.delete(db));
  inFlight.set(db, promise);
  return promise;
}
