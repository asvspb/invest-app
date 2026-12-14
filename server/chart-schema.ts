/**
 * @fileoverview SQLite schema for the chart feed (plan-charts-v2 §2, Этап 1):
 * daily candles + per-ticker feed metadata (last fetch, last trade date, status)
 * + user drawings on the chart (plan-charts-v2, Этап 3).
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
  status TEXT NOT NULL,
  history_complete INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS chart_drawings (
  id TEXT PRIMARY KEY,
  ticker TEXT NOT NULL,
  tool_type TEXT NOT NULL,
  points_json TEXT NOT NULL,
  style_json TEXT,
  scale_mode TEXT NOT NULL DEFAULT 'linear',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chart_drawings_ticker ON chart_drawings(ticker);
CREATE TABLE IF NOT EXISTS chart_dividends (
  secid TEXT NOT NULL,
  registry_close_date TEXT NOT NULL,
  value REAL NOT NULL,
  currency TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (secid, registry_close_date, currency)
);
CREATE INDEX IF NOT EXISTS idx_chart_dividends_secid ON chart_dividends(secid);
CREATE TABLE IF NOT EXISTS ruonia_daily (
  rate_date TEXT PRIMARY KEY,
  rate_pct REAL NOT NULL,
  fetched_at TEXT NOT NULL
);
`;

/** Idempotent chart schema — called from initDb() and from tests. */
export function applyChartSchema(db: Database.Database): void {
  db.exec(CHART_DDL);
  // Миграция для баз, созданных до появления флага history_complete.
  const columns = db.prepare("PRAGMA table_info(chart_feed_meta)").all() as Array<{ name: string }>;
  if (!columns.some((c) => c.name === "history_complete")) {
    db.exec("ALTER TABLE chart_feed_meta ADD COLUMN history_complete INTEGER NOT NULL DEFAULT 0");
  }
}
