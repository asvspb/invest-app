/**
 * @fileoverview Сборка сырых рядов 26 дополнительных кандидатов RMLI (Этап R4A)
 * строго из локального SQLite (0 HTTP, TD-49 = 0): рыночные ряды, rmli_iss_daily,
 * опциональные винтажи. Отсутствующие ряды → массив null и пропуск без ошибок.
 */

import type Database from "better-sqlite3";
import {
  RMLI_EXTENDED_SPECS,
  type RmliExtendedSpec,
} from "../src/shared/rmli-incremental";
import type { RmliFeatureColumn } from "../src/shared/rmli-model-types";
import { applyStationaryTransform, computeCausalRobustZ, projectDailyAsOf, projectVintageAsOf } from "../src/shared/rmli-transforms";
import { readCandleMap, readMarketHistoryMap, type SeriesMap } from "./rmli-series";
import { readIssDailyMap, readVintageSeries } from "./rmli-schema";
import { breadthTickers } from "./market-breadth";

const MARKET_AGE_DAYS = 10;
const GOLD_AGE_DAYS = 15;
const VINTAGE_AGE_DAYS = 45;
const SMA50 = 50;
const SMA200 = 200;
const MOMENTUM_YEAR_OBS = 252;
const VOL_WINDOW = 21;

function rawCandle(db: Database.Database, axis: readonly string[], ticker: string): Array<number | null> {
  return projectDailyAsOf(readCandleMap(db, ticker), axis, "strictly_prior_day", MARKET_AGE_DAYS);
}

function rawHistory(db: Database.Database, axis: readonly string[], seriesId: string, age = MARKET_AGE_DAYS): Array<number | null> {
  return projectDailyAsOf(readMarketHistoryMap(db, seriesId), axis, "close_same_day", age);
}

function rawVintage(db: Database.Database, axis: readonly string[], vintageId: string): Array<number | null> {
  return projectVintageAsOf(readVintageSeries(db, vintageId), axis, VINTAGE_AGE_DAYS, "strictly_prior_day");
}

/** Каузальная реализованная волатильность: std последних 21 лог-доходностей. */
function realizedVol21(series: Array<number | null>): Array<number | null> {
  const logRets: Array<number | null> = series.map((v, t) => {
    const prev = series[t - 1];
    return v !== null && prev !== null && prev !== undefined && v > 0 && prev > 0 ? Math.log(v / prev) : null;
  });
  return logRets.map((_, t) => {
    const window: number[] = [];
    for (let s = Math.max(1, t - VOL_WINDOW + 1); s <= t; s += 1) {
      const r = logRets[s];
      if (r !== null && r !== undefined) window.push(r);
    }
    if (window.length < VOL_WINDOW) return null;
    const mean = window.reduce((acc, v) => acc + v, 0) / window.length;
    const variance = window.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (window.length - 1);
    return Math.sqrt(variance);
  });
}

/** Доля тикеров с close > SMA(n) на каждую дату оси (каузально, только прошлое). */
function breadthAboveSma(db: Database.Database, axis: readonly string[], window: number): Array<number | null> {
  const loaded: SeriesMap[] = [];
  for (const ticker of breadthTickers()) {
    const map = readCandleMap(db, ticker);
    if (map.size > 0) loaded.push(map);
  }
  if (loaded.length === 0) return axis.map(() => null);
  // Предрасчёт close > SMA(n) по каждому тикеру: скользящее окно O(N) на тикер.
  const flags = loaded.map((map) => {
    const dates = [...map.keys()].sort();
    const out = new Map<string, boolean>();
    const win: number[] = [];
    for (const date of dates) {
      const close = map.get(date)!;
      win.push(close);
      if (win.length > window) win.shift();
      if (win.length === window) {
        const sma = win.reduce((acc, v) => acc + v, 0) / window;
        out.set(date, close > sma);
      }
    }
    return out;
  });
  return axis.map((date) => {
    let above = 0;
    let counted = 0;
    for (const flag of flags) {
      const f = flag.get(date);
      if (f === undefined) continue;
      counted += 1;
      if (f) above += 1;
    }
    return counted > 0 ? above / counted : null;
  });
}

/** ERP-прокси: 1Y лог-спред MCFTR/IMOEX (TR-премия) − доходность ОФЗ 5Y. */
function erpProxy(db: Database.Database, axis: readonly string[]): Array<number | null> {
  const mcftr = rawCandle(db, axis, "MCFTR");
  const imoex = rawCandle(db, axis, "IMOEX");
  const ofz5y = rawCandle(db, axis, "RU05Y");
  return axis.map((_, t) => {
    const pastM = mcftr[t - MOMENTUM_YEAR_OBS];
    const pastI = imoex[t - MOMENTUM_YEAR_OBS];
    const m = mcftr[t];
    const i = imoex[t];
    const r = ofz5y[t];
    if ([pastM, pastI, m, i, r].some((v) => v === null || v === undefined || (v as number) <= 0)) return null;
    return Math.log((m as number) / (pastM as number)) - Math.log((i as number) / (pastI as number)) - (r as number);
  });
}

/** Базис фьючерса IMOEXF: ln(IMOEXF_iss / IMOEX), close_same_day. */
function imoexfBasis(db: Database.Database, axis: readonly string[]): Array<number | null> {
  const fut = projectDailyAsOf(readIssDailyMap(db, "IMOEXF"), axis, "close_same_day", MARKET_AGE_DAYS);
  const spot = projectDailyAsOf(readCandleMap(db, "IMOEX"), axis, "close_same_day", MARKET_AGE_DAYS);
  return fut.map((v, t) => {
    const s = spot[t] ?? null;
    return v !== null && v > 0 && s !== null && s > 0 ? Math.log(v / s) : null;
  });
}

function rawSeriesOf(db: Database.Database, axis: readonly string[], spec: RmliExtendedSpec): Array<number | null> {
  const src = spec.source;
  switch (src.kind) {
    case "candle": return rawCandle(db, axis, src.ticker);
    case "history": return rawHistory(db, axis, src.seriesId, GOLD_AGE_DAYS);
    case "vintage": return rawVintage(db, axis, src.vintageId);
    case "iss": return projectDailyAsOf(readIssDailyMap(db, src.issSeriesId), axis, "close_same_day", MARKET_AGE_DAYS);
    case "derived":
      switch (src.derivedId) {
        case "cny_rub_vol21": return realizedVol21(rawCandle(db, axis, "CNYRUB.CETS"));
        case "imoex_vol21": return realizedVol21(rawCandle(db, axis, "IMOEX"));
        case "breadth_sma50": return breadthAboveSma(db, axis, SMA50);
        case "breadth_sma200": return breadthAboveSma(db, axis, SMA200);
        case "erp_proxy": return erpProxy(db, axis);
        case "imoexf_basis": return imoexfBasis(db, axis);
      }
  }
}

/**
 * Колонки кандидатов: стационарная трансформация + каузальный робастный Z,
 * как у якорных фич. Пустой ряд (все null) → колонка со значениями null.
 */
export function buildRmliExtendedColumns(db: Database.Database, axis: readonly string[]): RmliFeatureColumn[] {
  return RMLI_EXTENDED_SPECS.map((spec) => {
    const raw = rawSeriesOf(db, axis, spec);
    const stationary = applyStationaryTransform(raw, spec.transform, axis, true);
    return {
      id: spec.id,
      factorId: "extended_candidate" as const,
      labelRu: spec.labelRu,
      values: computeCausalRobustZ(stationary),
    };
  });
}

/** Число кандидатов с хотя бы одним конечным значением (диагностика CLI). */
export function countExtendedAvailable(cols: readonly RmliFeatureColumn[]): number {
  return cols.filter((c) => c.values.some((v) => v !== null && Number.isFinite(v))).length;
}
