/**
 * @fileoverview SQLite Point-in-Time витрина макрорядов RMLI: таблица
 * macro_vintage_obs и CRUD-хелперы (ревизии хранятся построчно).
 */

import type Database from "better-sqlite3";
import type { VintageObservation } from "../src/shared/rmli-types";

const RMLI_DDL = `
CREATE TABLE IF NOT EXISTS macro_vintage_obs (
  series_id TEXT NOT NULL, obs_date TEXT NOT NULL, pub_date TEXT NOT NULL,
  available_at TEXT NOT NULL, revision_seq INTEGER NOT NULL DEFAULT 0,
  value REAL NOT NULL, source TEXT NOT NULL,
  PRIMARY KEY (series_id, obs_date, revision_seq)
);
CREATE INDEX IF NOT EXISTS idx_macro_vintage_avail
  ON macro_vintage_obs (series_id, available_at);
CREATE TABLE IF NOT EXISTS rmli_iss_daily (
  series_id TEXT NOT NULL,
  trade_date TEXT NOT NULL,
  value REAL NOT NULL,
  source TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (series_id, trade_date)
);
CREATE INDEX IF NOT EXISTS idx_rmli_iss_series_date
  ON rmli_iss_daily (series_id, trade_date);
`;

export function applyRmliSchema(db: Database.Database): void {
  db.exec(RMLI_DDL);
}

/** Идемпотентный пакетный upsert ежедневных значений MOEX ISS (одна транзакция). */
export function upsertIssDailyBatch(
  db: Database.Database,
  seriesId: string,
  source: string,
  points: ReadonlyArray<{ date: string; value: number }>,
): void {
  const insert = db.prepare(
    "INSERT OR REPLACE INTO rmli_iss_daily (series_id, trade_date, value, source, fetched_at) VALUES (?, ?, ?, ?, ?)",
  );
  const fetchedAt = new Date().toISOString();
  db.transaction(() => {
    for (const p of points) insert.run(seriesId, p.date, p.value, source, fetchedAt);
  })();
}

/** Карта date → value ежедневного ряда ISS (только чтение). */
export function readIssDailyMap(db: Database.Database, seriesId: string): Map<string, number> {
  const rows = db
    .prepare("SELECT trade_date, value FROM rmli_iss_daily WHERE series_id = ? ORDER BY trade_date")
    .all(seriesId) as Array<{ trade_date: string; value: number }>;
  const map = new Map<string, number>();
  for (const row of rows) map.set(row.trade_date, row.value);
  return map;
}

interface VintageRowSql {
  series_id: string;
  obs_date: string;
  pub_date: string;
  available_at: string;
  revision_seq: number;
  value: number;
  source: string;
}

/** Идемпотентный пакетный upsert (INSERT OR REPLACE в одной транзакции). */
export function upsertVintageBatch(db: Database.Database, rows: readonly VintageObservation[]): void {
  const insert = db.prepare(
    "INSERT OR REPLACE INTO macro_vintage_obs (series_id, obs_date, pub_date, available_at, revision_seq, value, source) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  db.transaction(() => {
    for (const r of rows) {
      insert.run(r.seriesId, r.obsDate, r.pubDate, r.availableAt, r.revisionSeq, r.value, r.source);
    }
  })();
}


function toVintage(row: VintageRowSql): VintageObservation {
  return {
    seriesId: row.series_id, obsDate: row.obs_date, pubDate: row.pub_date,
    availableAt: row.available_at, revisionSeq: row.revision_seq,
    value: row.value, source: row.source,
  };
}

export function readVintageSeries(db: Database.Database, seriesId: string): VintageObservation[] {
  const rows = db
    .prepare("SELECT * FROM macro_vintage_obs WHERE series_id = ? ORDER BY obs_date, revision_seq")
    .all(seriesId) as VintageRowSql[];
  return rows.map(toVintage);
}

export interface VintageCoverageRow {
  seriesId: string;
  obsCount: number;
  firstObsDate: string | null;
  lastObsDate: string | null;
}

export function listVintageCoverage(db: Database.Database): VintageCoverageRow[] {
  const rows = db
    .prepare(
      "SELECT series_id AS seriesId, COUNT(*) AS obsCount, MIN(obs_date) AS firstObsDate, MAX(obs_date) AS lastObsDate FROM macro_vintage_obs GROUP BY series_id ORDER BY series_id",
    )
    .all() as unknown as VintageCoverageRow[];
  return rows;
}
