/**
 * @fileoverview Idempotent SQLite schema «Календаря событий» (ТЗ-2 §3.1):
 * ручные события/оверрайды и SWR-кеш внешних источников.
 * Вызывается из initDb() рядом с остальными *-schema.ts.
 */

import type Database from "better-sqlite3";

const DDL = `
CREATE TABLE IF NOT EXISTS calendar_manual_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  override_event_id TEXT,
  event_date TEXT NOT NULL,
  time_msk TEXT,
  event_type TEXT NOT NULL,
  importance TEXT NOT NULL DEFAULT 'med',
  status TEXT NOT NULL DEFAULT 'planned',
  unconfirmed INTEGER NOT NULL DEFAULT 0,
  moved_from_date TEXT,
  title TEXT NOT NULL,
  details TEXT,
  tickers TEXT,
  sectors TEXT,
  impact_rules TEXT,
  source_name TEXT NOT NULL DEFAULT 'Вручную',
  source_url TEXT,
  forecast TEXT,
  actual TEXT,
  previous TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cal_manual_date ON calendar_manual_events(event_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cal_manual_override
  ON calendar_manual_events(override_event_id) WHERE override_event_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS calendar_sync_cache (
  source_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  last_error TEXT
);
`;

export function applyCalendarSchema(db: Database.Database): void {
  db.exec(DDL);
}
