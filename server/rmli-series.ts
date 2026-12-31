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
  for (const candle of readDailyCandles(db, ticker)) {
    map.set(candle.date, candle.close);
  }
  return map;
}

export function readMarketHistoryMap(db: Database.Database, seriesId: string): SeriesMap {
  const rows = db
    .prepare("SELECT trade_date, close FROM market_history_daily WHERE series_id = ? ORDER BY trade_date")
    .all(seriesId) as Array<{ trade_date: string; close: number }>;
  const map: SeriesMap = new Map();
  for (const row of rows) map.set(row.trade_date, row.close);
  return map;
}

export function readRuoniaMap(db: Database.Database): SeriesMap {
  const rows = db
    .prepare("SELECT rate_date, rate_pct FROM ruonia_daily ORDER BY rate_date")
    .all() as Array<{ rate_date: string; rate_pct: number }>;
  const map: SeriesMap = new Map();
  for (const row of rows) map.set(row.rate_date, row.rate_pct);
  return map;
}

export function readCbrFxMap(db: Database.Database, currency: string): SeriesMap {
  const rows = db
    .prepare("SELECT rate_date, rate FROM cbr_fx_history_daily WHERE currency = ? ORDER BY rate_date")
    .all(currency) as Array<{ rate_date: string; rate: number }>;
  const map: SeriesMap = new Map();
  for (const row of rows) map.set(row.rate_date, row.rate);
  return map;
}

/** Мастер-ось торговых дат: объединение отсортированных дат указанных рядов. */
export function unionDates(maps: readonly SeriesMap[]): string[] {
  const set = new Set<string>();
  for (const map of maps) {
    for (const date of map.keys()) set.add(date);
  }
  return [...set].sort();
}

/**
 * Универсальный индекс капитализации ставки (ACT/365, старт 100): из ряда
 * «% годовых» строит накопленный индекс; TD-75 — используется и для RUSFARCNY.
 */
export function buildRateCapitalizationIndex(rateByDate: SeriesMap): SeriesMap {
  const dates = [...rateByDate.keys()].sort();
  const out: SeriesMap = new Map();
  let index = 100;
  for (let i = 0; i < dates.length; i += 1) {
    const date = dates[i]!;
    const ratePct = rateByDate.get(date)!;
    if (i > 0) {
      const prevDate = dates[i - 1]!;
      const dtDays = Math.max(
        1,
        Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${prevDate}T00:00:00Z`)) / 86_400_000),
      );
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
  for (const [date, og] of sectorCandles.get("MOEXOG") ?? []) {
    const mm = sectorCandles.get("MOEXMM")?.get(date);
    const fn = sectorCandles.get("MOEXFN")?.get(date);
    const eu = sectorCandles.get("MOEXEU")?.get(date);
    const cn = sectorCandles.get("MOEXCN")?.get(date);
    if (
      og === undefined || mm === undefined || fn === undefined || eu === undefined || cn === undefined ||
      og <= 0 || mm <= 0 || fn <= 0 || eu <= 0 || cn <= 0
    ) {
      continue;
    }
    out.set(date, Math.sqrt(og * mm) / Math.cbrt(fn * eu * cn));
  }
  return out;
}
