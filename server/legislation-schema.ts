/**
 * @fileoverview Idempotent SQLite schema for Legislative Watch (ТЗ spec-legislative-watch §1).
 * Same pattern as other `*-schema.ts`: CREATE TABLE IF NOT EXISTS, called from initDb().
 */

import type Database from "better-sqlite3";

const DDL = `
CREATE TABLE IF NOT EXISTS legislative_watch (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE,
  title TEXT NOT NULL,
  source_name TEXT,
  source_url TEXT NOT NULL,
  stage TEXT NOT NULL,
  stage_date TEXT NOT NULL,
  probability REAL,
  effective_date TEXT,
  date_unconfirmed INTEGER NOT NULL DEFAULT 0,
  importance TEXT NOT NULL DEFAULT 'high',
  impact_sectors TEXT,
  impact_tickers TEXT,
  impact_rules TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_leg_stage ON legislative_watch(stage, stage_date);
CREATE INDEX IF NOT EXISTS idx_leg_effective ON legislative_watch(effective_date);

CREATE TABLE IF NOT EXISTS legislative_stage_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  legislation_id INTEGER NOT NULL,
  from_stage TEXT,
  to_stage TEXT NOT NULL,
  stage_date TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_leg_hist_lid ON legislative_stage_history(legislation_id, id);
`;

export function applyLegislationSchema(db: Database.Database): void {
  db.exec(DDL);
}
