/**
 * @fileoverview Portfolio ledger schema (spec-portfolio-iter2 §6, architecture §3).
 * Idempotent DDL only; tables start empty (no backfill).
 */

import type Database from "better-sqlite3";

export const PORTFOLIO_DDL = `
CREATE TABLE IF NOT EXISTS policy_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version_label TEXT NOT NULL UNIQUE,
  approved_at TEXT NOT NULL,
  as_of_date TEXT NOT NULL,
  anchor_key_rate REAL NOT NULL,
  d_stop REAL NOT NULL,
  d_buffer REAL NOT NULL,
  profile_json TEXT NOT NULL,
  weights_json TEXT NOT NULL,
  gates_json TEXT NOT NULL,
  notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 0,
  macro_passport_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_policy_active ON policy_versions(is_active);
CREATE TABLE IF NOT EXISTS portfolio_lots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_type TEXT NOT NULL,
  asset_class TEXT NOT NULL,
  secid TEXT NOT NULL,
  title TEXT NOT NULL,
  quantity REAL NOT NULL,
  avg_buy_price REAL NOT NULL,
  face_value REAL,
  buy_date TEXT NOT NULL,
  maturity_date TEXT,
  offer_date TEXT,
  issuer TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_lots_status ON portfolio_lots(status);
CREATE TABLE IF NOT EXISTS portfolio_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lot_id INTEGER,
  ts TEXT NOT NULL,
  kind TEXT NOT NULL,
  account_type TEXT NOT NULL,
  secid TEXT NOT NULL,
  quantity REAL NOT NULL,
  amount_rub REAL NOT NULL,
  tax_rub REAL NOT NULL DEFAULT 0,
  fee_rub REAL NOT NULL DEFAULT 0,
  policy_version_id INTEGER,
  reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_tx_lot ON portfolio_transactions(lot_id);
CREATE INDEX IF NOT EXISTS idx_tx_ts ON portfolio_transactions(ts);
CREATE TABLE IF NOT EXISTS portfolio_nav (
  as_of_date TEXT PRIMARY KEY,
  total_value_rub REAL NOT NULL,
  external_flow_rub REAL NOT NULL DEFAULT 0,
  total_return_index REAL NOT NULL,
  hwm_peak REAL NOT NULL,
  drawdown REAL NOT NULL,
  days_below_d_test INTEGER NOT NULL DEFAULT 0,
  days_below_d_stop INTEGER NOT NULL DEFAULT 0,
  valuation_stale INTEGER NOT NULL DEFAULT 0,
  computed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rebalance_confirmations (
  plan_id TEXT PRIMARY KEY,
  policy_version_id INTEGER NOT NULL,
  confirmed_at TEXT NOT NULL
);
`;

const MACRO_PASSPORT_COLUMN = "macro_passport_json";

/** Идемпотентная миграция существующей БД: колонка паспорта в policy_versions. */
function ensurePolicyMacroPassportColumn(db: Database.Database): void {
  const columns = db.prepare("PRAGMA table_info(policy_versions)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === MACRO_PASSPORT_COLUMN)) {
    db.exec(`ALTER TABLE policy_versions ADD COLUMN ${MACRO_PASSPORT_COLUMN} TEXT`);
  }
}

export function applyPortfolioSchema(db: Database.Database): void {
  db.exec(PORTFOLIO_DDL);
  ensurePolicyMacroPassportColumn(db);
}
