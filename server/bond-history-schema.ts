/**
 * @fileoverview SQLite schema для истории тела облигаций (MOEX ISS /history/).
 * Идемпотентный DDL, таблица стартует пустой; кеш наполняется по запросу.
 */

import type Database from "better-sqlite3";

export const BOND_HISTORY_DDL = `
CREATE TABLE IF NOT EXISTS bond_history_daily (
  secid TEXT NOT NULL,
  board_id TEXT NOT NULL,
  trade_date TEXT NOT NULL,
  open REAL NOT NULL,
  high REAL NOT NULL,
  low REAL NOT NULL,
  close REAL NOT NULL,
  face_value REAL NOT NULL,
  face_unit TEXT NOT NULL,
  ytm REAL,
  volume INTEGER,
  value_rub REAL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (secid, board_id, trade_date)
);
CREATE INDEX IF NOT EXISTS idx_bond_history_lookup
  ON bond_history_daily (secid, board_id, trade_date);
`;

/** Применить DDL истории облигаций к открытой БД. */
export function applyBondHistorySchema(db: Database.Database): void {
  db.exec(BOND_HISTORY_DDL);
}

interface BondHistoryRow {
  trade_date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  face_value: number;
  face_unit: string;
  ytm: number | null;
  volume: number | null;
  value_rub: number | null;
}

const SELECT_COLUMNS =
  "trade_date, open, high, low, close, face_value, face_unit, ytm, volume, value_rub";

/** Строки истории по бумаге/борде, по возрастанию даты. */
export function readBondHistory(
  db: Database.Database,
  secid: string,
  boardId: string,
): Array<{
  date: string; open: number; high: number; low: number; close: number;
  faceValue: number; faceUnit: string; ytm: number | null;
  volume: number | null; valueRub: number | null;
}> {
  const rows = db
    .prepare(
      `SELECT ${SELECT_COLUMNS} FROM bond_history_daily`
      + " WHERE secid = ? AND board_id = ? ORDER BY trade_date",
    )
    .all(secid, boardId) as BondHistoryRow[];
  return rows.map((row) => ({
    date: row.trade_date,
    open: row.open,
    high: row.high,
    low: row.low,
    close: row.close,
    faceValue: row.face_value,
    faceUnit: row.face_unit,
    ytm: row.ytm,
    volume: row.volume,
    valueRub: row.value_rub,
  }));
}

export type BondHistoryStored = ReturnType<typeof readBondHistory>[number];

interface FetchedAtRow { fetched_at: string | null }

/** Последний `fetched_at` по бумаге (TTL-проверка), null если таблица пуста. */
export function lastBondHistoryFetch(
  db: Database.Database,
  secid: string,
  boardId: string,
): string | null {
  const row = db
    .prepare("SELECT MAX(fetched_at) AS fetched_at FROM bond_history_daily WHERE secid = ? AND board_id = ?")
    .get(secid, boardId) as FetchedAtRow | undefined;
  return row?.fetched_at ?? null;
}

/**
 * Запись страницы истории одной транзакцией (INSERT OR REPLACE).
 * Возвращает число записанных строк.
 */
export function writeBondHistory(
  db: Database.Database,
  secid: string,
  boardId: string,
  points: BondHistoryStored[],
  fetchedAt: string,
): number {
  if (points.length === 0) return 0;
  const stmt = db.prepare(
    `INSERT OR REPLACE INTO bond_history_daily (${SELECT_COLUMNS}, secid, board_id, fetched_at)`
    + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const writeAll = db.transaction((rows: BondHistoryStored[]) => {
    for (const point of rows) {
      stmt.run(
        point.date, point.open, point.high, point.low, point.close,
        point.faceValue, point.faceUnit, point.ytm, point.volume, point.valueRub,
        secid, boardId, fetchedAt,
      );
    }
  });
  writeAll(points);
  return points.length;
}

/** Отметка свежести даже при нуле новых баров (выходной/праздник). */
export function touchBondHistoryFetch(
  db: Database.Database,
  secid: string,
  boardId: string,
  fetchedAt: string,
): void {
  db.prepare(
    "UPDATE bond_history_daily SET fetched_at = ? WHERE secid = ? AND board_id = ?",
  ).run(fetchedAt, secid, boardId);
}
