/**
 * @fileoverview GLI Этап G3: общие фикстуры тестов снапшоттера (BOOK_DDL,
 * seedGliForecastDb, ось xauusd/винтажи dgs10-dgs2) — вынесено из
 * gli-snapshot.test.ts по лимиту <300 строк/файл (AGENTS §6.1).
 */

import Database from "better-sqlite3";
import { applyChartSchema } from "../chart-schema";
import { applyRmliSchema } from "../rmli-schema";
import { writeDailyCandles } from "../chart-store";

export const BOOK_DDL = `
CREATE TABLE IF NOT EXISTS forecasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, metric TEXT NOT NULL, source TEXT NOT NULL, author TEXT,
  target_date TEXT NOT NULL, predicted_value REAL NOT NULL, direction TEXT, probability REAL,
  made_at TEXT NOT NULL, horizon_days INTEGER NOT NULL, notes TEXT
);
CREATE TABLE IF NOT EXISTS observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, metric TEXT NOT NULL, as_of_date TEXT NOT NULL,
  value REAL NOT NULL, source TEXT NOT NULL, UNIQUE(metric, as_of_date, source)
);`;

export const today = new Date().toISOString().slice(0, 10);
export const dates = Array.from({ length: 420 }, (_, i) =>
  new Date(Date.parse(`${today}T00:00:00Z`) - (419 - i) * 86_400_000).toISOString().slice(0, 10));
export const vrows = dates.flatMap((d, i) => [
  { series_id: "fred_dgs10", obs_date: d, value: 4.2 - 0.001 * i },
  { series_id: "fred_dgs2", obs_date: d, value: 4.0 - 0.001 * i },
]);

/** Свежая ось (до сегодня) + винтажи dgs10/dgs2 → макро-контур даёт pointLog. */
export function seedGliForecastDb(db: Database.Database): void {
  applyChartSchema(db);
  applyRmliSchema(db);
  db.exec(BOOK_DDL);
  writeDailyCandles(db, "xauusd", "test_seed", dates.map((d, i) => ({
    date: d, open: 3600 - i * 0.05, high: 3601 - i * 0.05, low: 3599 - i * 0.05, close: 3600 - i * 0.05,
  })));
  const vinsert = db.prepare(`INSERT INTO macro_vintage_obs (series_id, obs_date, pub_date, available_at, revision_seq, value, source)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  db.transaction(() => { for (const r of vrows) vinsert.run(r.series_id, r.obs_date, r.obs_date, r.obs_date, 0, r.value, "test_seed"); })();
}

