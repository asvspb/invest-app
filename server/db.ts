/**
 * @fileoverview SQLite storage for the forecast book (better-sqlite3, no ORM).
 * Schema is created with CREATE TABLE IF NOT EXISTS — no migration framework at this scale.
 */

import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const DATA_DIR = process.env.DATA_DIR ?? "data";
const DB_PATH = path.join(DATA_DIR, "invest.db");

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
CREATE INDEX IF NOT EXISTS idx_forecasts_open ON forecasts(metric, target_date);
CREATE INDEX IF NOT EXISTS idx_obs_metric_date ON observations(metric, as_of_date);
`;

export function initDb(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");
  db.exec(DDL);
  console.info(`Forecast book DB ready: ${DB_PATH}`);
}

export function getDb(): Database.Database {
  if (!db) throw new Error("[db] initDb() was not called");
  return db;
}
