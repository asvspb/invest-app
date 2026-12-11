/**
 * @fileoverview SQLite schema for the chart feed (plan-charts-v2 §2, Этап 1):
 * daily candles + per-ticker feed metadata (last fetch, last trade date, status).
 */

import type Database from "better-sqlite3";

const CHART_DDL = `
CREATE TABLE IF NOT EXISTS chart_candles_daily (
  ticker TEXT NOT NULL,
  source TEXT NOT NULL,
  trade_date TEXT NOT NULL,
  open REAL NOT NULL,
  high REAL NOT NULL,
  low REAL NOT NULL,
  close REAL NOT NULL,
  volume REAL,
  PRIMARY KEY (ticker, trade_date)
);
CREATE INDEX IF NOT EXISTS idx_chart_candles_daily_ticker
  ON chart_candles_daily (ticker, trade_date);
CREATE TABLE IF NOT EXISTS chart_feed_meta (
  ticker TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  last_fetched_at TEXT NOT NULL,
  last_trade_date TEXT,
  status TEXT NOT NULL
);
`;

/** Idempotent chart schema — called from initDb() and from tests. */
export function applyChartSchema(db: Database.Database): void {
  db.exec(CHART_DDL);
}
