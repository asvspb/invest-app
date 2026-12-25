/**
 * @fileoverview Еженедельный рыночный ориентир КС (Этап M5.2): КБД ОФЗ 1Y из
 * локального SQLite (readMoneyMarket + KEYRATE — 0 HTTP-запросов) → строка
 * forecasts source="market_implied" с недельной идемпотентностью.
 */

import type Database from "better-sqlite3";
import { readMoneyMarket } from "./money-market";
import { readDailyCandles } from "./chart-store";
import {
  buildMarketImpliedForecast,
  MARKET_IMPLIED_HORIZON_DAYS,
  MARKET_IMPLIED_SOURCE,
  shouldCreateMarketImpliedSnapshot,
} from "../src/shared/forecast-calibration";
import type { Forecast } from "../src/shared/types";

const TICKER_KEYRATE = "KEYRATE";
const TENOR_1Y = 1;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface MarketImpliedSnapshotResult {
  created: boolean;
  forecast: Forecast | null;
  /** Причина отказа при created=false (для журнала и диагностики). */
  reason: string | null;
}

function lastKeyRateFromCandles(db: Database.Database): { value: number; date: string } | null {
  const last = readDailyCandles(db, TICKER_KEYRATE).at(-1);
  return last && Number.isFinite(last.close) ? { value: last.close, date: last.date } : null;
}

/** Fallback: последний факт observations metric='key_rate' (когда KEYRATE-фид пуст). */
function lastKeyRateFromObservations(db: Database.Database): { value: number; date: string } | null {
  const row = db
    .prepare(
      "SELECT as_of_date, value FROM observations WHERE metric = 'key_rate'"
      + " ORDER BY as_of_date DESC, id DESC LIMIT 1",
    )
    .get() as { as_of_date: string; value: number } | undefined;
  if (!row || !Number.isFinite(row.value)) return null;
  return { value: row.value, date: row.as_of_date };
}

function insertForecast(db: Database.Database, draft: ReturnType<typeof buildMarketImpliedForecast>): Forecast {
  const info = db
    .prepare(
      `INSERT INTO forecasts
       (metric, source, author, target_date, predicted_value, direction, probability, made_at, horizon_days, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      draft.metric, draft.source, draft.author, draft.target_date, draft.predicted_value,
      draft.direction, draft.probability, draft.made_at, draft.horizon_days, draft.notes,
    );
  return db.prepare("SELECT * FROM forecasts WHERE id = ?").get(info.lastInsertRowid) as Forecast;
}

/**
 * Читает КБД 1Y и КС строго из локальной БД (0 HTTP), соблюдает недельную
 * идемпотентность и уникальность target_date; при отказе — created=false.
 */
export function captureMarketImpliedForecast(
  db: Database.Database,
  nowIso?: string,
): MarketImpliedSnapshotResult {
  const madeAt = nowIso ?? new Date().toISOString();
  const money = readMoneyMarket(db);
  const ru01y = money.items.find((item) => item.tenorYears === TENOR_1Y);
  if (money.asOf === null || !ISO_DATE_RE.test(money.asOf) || ru01y?.ytmPercent === undefined
    || ru01y.ytmPercent === null) {
    return { created: false, forecast: null, reason: "no_ru01y_yield" };
  }
  const keyRate = lastKeyRateFromCandles(db) ?? lastKeyRateFromObservations(db);
  const draft = buildMarketImpliedForecast({
    asOf: money.asOf,
    ru01yYtmPct: ru01y.ytmPercent,
    keyRatePct: keyRate?.value ?? null,
    nowIso: madeAt,
  });
  if (draft.target_date.length !== 10 || draft.target_date === money.asOf) {
    return { created: false, forecast: null, reason: "invalid_target_date" };
  }
  const row = db
    .prepare(
      "SELECT MAX(made_at) AS last FROM forecasts WHERE source = ?"
      + " AND metric = ? AND horizon_days = ?",
    )
    .get(MARKET_IMPLIED_SOURCE, draft.metric, MARKET_IMPLIED_HORIZON_DAYS) as
    { last: string | null };
  const existingTargetDates = (db
    .prepare("SELECT target_date FROM forecasts WHERE source = ? AND metric = ?")
    .all(MARKET_IMPLIED_SOURCE, draft.metric) as Array<{ target_date: string }>)
    .map((r) => r.target_date);
  if (!shouldCreateMarketImpliedSnapshot(row.last, madeAt, existingTargetDates, draft.target_date)) {
    return { created: false, forecast: null, reason: "cadence_or_duplicate" };
  }
  return { created: true, forecast: insertForecast(db, draft), reason: null };
}
