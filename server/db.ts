/**
 * @fileoverview SQLite storage for the forecast book (better-sqlite3, no ORM).
 * Schema is created with CREATE TABLE IF NOT EXISTS — no migration framework at this scale.
 */

import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { applyChartSchema } from "./chart-schema";
import { applyPortfolioSchema } from "./portfolio-schema";
import { applyBondHistorySchema } from "./bond-history-schema";
import { ensureCbrFxHistorySchema } from "./cbr-fx-history";
import { applyRmliSchema } from "./rmli-schema";
import { applyLegislationSchema } from "./legislation-schema";
import { applyCalendarSchema } from "./calendar-schema";

// DATA_DIR читается лениво (при initDb), а не при импорте: иначе тесты и инструменты,
// задающие DATA_DIR после загрузки модуля, молча писали бы в живой data/invest.db.
const dataDir = (): string => process.env.DATA_DIR ?? "data";

let db: Database.Database | null = null;

const DDL = `
CREATE TABLE IF NOT EXISTS forecasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  metric TEXT NOT NULL,
  source TEXT NOT NULL,
  author TEXT,
  target_date TEXT NOT NULL,
  predicted_value REAL NOT NULL,
  direction TEXT,
  probability REAL,
  made_at TEXT NOT NULL,
  horizon_days INTEGER NOT NULL,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  metric TEXT NOT NULL,
  as_of_date TEXT NOT NULL,
  value REAL NOT NULL,
  source TEXT NOT NULL,
  UNIQUE(metric, as_of_date, source)
);
CREATE TABLE IF NOT EXISTS sector_indicators (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sector TEXT NOT NULL,
  week TEXT NOT NULL,
  index_value REAL NOT NULL,
  imoex_value REAL NOT NULL,
  rs_6m REAL,
  margin_trend TEXT,
  margin_streak INTEGER,
  regulatory_flag INTEGER DEFAULT 0,
  regulatory_note TEXT,
  UNIQUE(sector, week)
);
CREATE TABLE IF NOT EXISTS sector_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sector TEXT NOT NULL,
  created_at TEXT NOT NULL,
  note TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_forecasts_open ON forecasts(metric, target_date);
CREATE INDEX IF NOT EXISTS idx_obs_metric_date ON observations(metric, as_of_date);
CREATE TABLE IF NOT EXISTS market_history_daily (
  series_id TEXT NOT NULL,
  trade_date TEXT NOT NULL,
  close REAL NOT NULL,
  source TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (series_id, trade_date)
);
CREATE INDEX IF NOT EXISTS idx_market_history_daily_date
  ON market_history_daily (trade_date);
`;

export function initDb(): void {
  const dbPath = path.join(dataDir(), "invest.db");
  fs.mkdirSync(dataDir(), { recursive: true });
  db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(DDL);
  applyChartSchema(db);
  applyPortfolioSchema(db);
  applyBondHistorySchema(db);
  ensureCbrFxHistorySchema(db);
  applyRmliSchema(db);
  applyLegislationSchema(db);
  applyCalendarSchema(db);
  console.info(`Forecast book DB ready: ${dbPath}`);
}

export function getDb(): Database.Database {
  if (!db) throw new Error("[db] initDb() was not called");
  return db;
}
