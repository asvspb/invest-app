/**
 * @fileoverview Низкоуровневые читатели ежедневных рядов RMLI из SQLite
 * (chart_candles_daily, market_history_daily, ruonia_daily, cbr_fx_history_daily).
 * Только локальное чтение: 0 сетевых вызовов, 0 записей (инвариант TD-49).
 */

import type Database from "better-sqlite3";
import { readDailyCandles } from "./chart-store";

/** Карта date → close ежедневного ряда. */
export type SeriesMap = Map<string, number>;

export function readCandleMap(db: Database.Database, ticker: string): SeriesMap {
  const map: SeriesMap = new Map();
  for (const candle of readDailyCandles(db, ticker)) map.set(candle.date, candle.close);
  return map;
}

/**
 * Алиасы тикеров RMLI → production-ряды `market_history_daily`, хранимые под
 * id классов активов с квалифицированным `source` (server/market-history.ts).
 * Шаг 2 каскада читает СТРОГО с `AND source = ?` — иначе в таргет попал бы
 * старый pre-Batch-3 прокси под тем же classId.
 */
export const MARKET_HISTORY_ALIASES: Readonly<Record<string, { classId: string; source: string }>> = {
  RUSFARIND: { classId: "money_market", source: "moex_iss:RUSFARIND" },
  RUGBITR3Y: { classId: "ofz_pd_ladder", source: "moex_iss:RUGBITR3Y" },
  RUCBTRAA3YNS: { classId: "corporate_bonds", source: "moex_iss:RUCBTRAA3YNS" },
  MCFTR: { classId: "index_equities", source: "moex_iss:MCFTR" },
  "cbr:gold": { classId: "gold", source: "cbr:gold" },
};

function loadHistoryRows(db: Database.Database, sql: string, args: readonly string[]): SeriesMap {
  const rows = db.prepare(sql).all(...args) as Array<{ trade_date: string; close: number }>;
  const map: SeriesMap = new Map();
  for (const row of rows) map.set(row.trade_date, row.close);
  return map;
}

/** Каскад: точное `series_id` → classId + строгий `source` → только `source`. */
export function readMarketHistoryMap(db: Database.Database, seriesId: string): SeriesMap {
  const byId = loadHistoryRows(
    db,
    "SELECT trade_date, close FROM market_history_daily WHERE series_id = ? ORDER BY trade_date",
    [seriesId],
  );
  if (byId.size > 0) return byId;
  const alias = MARKET_HISTORY_ALIASES[seriesId];
  if (alias === undefined) return byId;
  const byClass = loadHistoryRows(
    db,
    "SELECT trade_date, close FROM market_history_daily WHERE series_id = ? AND source = ? ORDER BY trade_date",
    [alias.classId, alias.source],
  );
  if (byClass.size > 0) return byClass;
  return loadHistoryRows(
    db,
    "SELECT trade_date, close FROM market_history_daily WHERE source = ? ORDER BY trade_date",
    [alias.source],
  );
}

export function readRuoniaMap(db: Database.Database): SeriesMap {
  const rows = db.prepare("SELECT rate_date, rate_pct FROM ruonia_daily ORDER BY rate_date")
    .all() as Array<{ rate_date: string; rate_pct: number }>;
  const map: SeriesMap = new Map();
  for (const row of rows) map.set(row.rate_date, row.rate_pct);
  return map;
}

export function readCbrFxMap(db: Database.Database, currency: string): SeriesMap {
  const rows = db.prepare("SELECT rate_date, rate FROM cbr_fx_history_daily WHERE currency = ? ORDER BY rate_date")
    .all(currency) as Array<{ rate_date: string; rate: number }>;
  const map: SeriesMap = new Map();
  for (const row of rows) map.set(row.rate_date, row.rate);
  return map;
}

/** Мастер-ось торговых дат: объединение отсортированных дат указанных рядов. */
export function unionDates(maps: readonly SeriesMap[]): string[] {
  const set = new Set<string>();
  for (const map of maps) for (const date of map.keys()) set.add(date);
  return [...set].sort();
}

/** Универсальный индекс капитализации ставки (ACT/365, старт 100); TD-75 — и для RUSFARCNY. */
export function buildRateCapitalizationIndex(rateByDate: SeriesMap): SeriesMap {
  const dates = [...rateByDate.keys()].sort();
  const out: SeriesMap = new Map();
  let index = 100;
  for (let i = 0; i < dates.length; i += 1) {
    const date = dates[i]!;
    const ratePct = rateByDate.get(date)!;
    if (i > 0) {
      const dtMs = Date.parse(`${date}T00:00:00Z`) - Date.parse(`${dates[i - 1]!}T00:00:00Z`);
      const dtDays = Math.max(1, Math.round(dtMs / 86_400_000));
      index *= 1 + (ratePct / 100) * (dtDays / 365);
    }
    out.set(date, index);
  }
  return out;
}

/** Обратная совместимость: синтетический индекс капитализации RUONIA (cashTr до RUSFARIND). */
export const buildRuoniaCapitalizationIndex = buildRateCapitalizationIndex;

/** Диагностический лог-ряд ротации SYN:EXPORT_DOMESTIC = √(OG·MM)/∛(FN·EU·CN). */
export function computeExportDomesticMap(sectorCandles: ReadonlyMap<string, SeriesMap>): SeriesMap {
  const out: SeriesMap = new Map();
  const pos = (v: number | undefined): v is number => v !== undefined && Number.isFinite(v) && v > 0;
  for (const [date, og] of sectorCandles.get("MOEXOG") ?? []) {
    const mm = sectorCandles.get("MOEXMM")?.get(date);
    const fn = sectorCandles.get("MOEXFN")?.get(date);
    const eu = sectorCandles.get("MOEXEU")?.get(date);
    const cn = sectorCandles.get("MOEXCN")?.get(date);
    if (!pos(og) || !pos(mm) || !pos(fn) || !pos(eu) || !pos(cn)) continue;
    out.set(date, Math.sqrt(og * mm) / Math.cbrt(fn * eu * cn));
  }
  return out;
}

const FINITE_POSITIVE = (v: number | null | undefined): v is number =>
  v !== null && v !== undefined && Number.isFinite(v) && v > 0;

/**
 * Бесшовная склейка cashTr: RUSFARIND с первого бара, до него — индекс RUONIA,
 * перемасштабированный scale = rusfar[firstIdx] / ruoniaIdx[firstIdx]. Scale
 * живёт только в t < firstIdx: лог-приращения до стыка инвариантны, скачка
 * уровня нет. Без RUSFARIND — прежнее поведение (RUONIA до fallbackCutoff).
 */
export function spliceCashIndexTr(
  axis: readonly string[],
  rusfar: ReadonlyArray<number | null>,
  ruoniaIdx: ReadonlyArray<number | null>,
  fallbackCutoff = "2018-01-09",
): Array<number | null> {
  const firstIdx = rusfar.findIndex((v) => FINITE_POSITIVE(v));
  if (firstIdx === -1) return axis.map((d, t) => (d < fallbackCutoff ? ruoniaIdx[t] ?? null : null));
  const scale = FINITE_POSITIVE(ruoniaIdx[firstIdx]) ? rusfar[firstIdx]! / ruoniaIdx[firstIdx]! : null;
  return axis.map((d, t) => {
    if (t >= firstIdx) return rusfar[t] ?? null;
    if (scale === null) return d < fallbackCutoff ? ruoniaIdx[t] ?? null : null;
    return FINITE_POSITIVE(ruoniaIdx[t]) ? ruoniaIdx[t]! * scale : null;
  });
}
