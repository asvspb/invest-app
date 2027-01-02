/**
 * @fileoverview Legislative Watch storage: CRUD, transactional stage transition with
 * history, idempotent forecast-book sync at `signed` (ТЗ spec-legislative-watch §3).
 */

import type Database from "better-sqlite3";
import { mapLegislationToImpact, computeLastUpdatedDays } from "../src/shared/legislation-rules";
import type { ValidatedStagePatch } from "../src/shared/legislation-validate";
import type {
  LegislationFreshness,
  LegislativeImpact,
  LegislativeRow,
  LegislativeStageHistory,
  LegalStage,
  ValidatedLegislation,
} from "../src/shared/legislation-types";

const SORT_SQL =
  "ORDER BY (effective_date IS NULL) ASC, effective_date ASC, stage_date DESC";
const FORECAST_SOURCE = "legislation";

/** ISO date (YYYY-MM-DD) in Europe/Moscow — единый календарь для stage/effective дат. */
export const moscowTodayIso = (): string =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });

export interface LegislationWithImpact {
  item: LegislativeRow;
  impact: LegislativeImpact;
}

const nowIso = (): string => new Date().toISOString();

const COLUMNS = `id, code, title, source_name, source_url, stage, stage_date, probability,
  effective_date, date_unconfirmed, importance, impact_sectors, impact_tickers, impact_rules,
  notes, created_at, updated_at`;

function rowOf(db: Database.Database, id: number): LegislativeRow | undefined {
  return db.prepare(`SELECT ${COLUMNS} FROM legislative_watch WHERE id = ?`).get(id) as
    LegislativeRow | undefined;
}

export function listLegislation(
  db: Database.Database,
  filters: { stage?: string; sector?: string; ticker?: string },
): LegislativeRow[] {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filters.stage !== undefined) { clauses.push("stage = ?"); params.push(filters.stage); }
  let rows = db.prepare(
    `SELECT ${COLUMNS} FROM legislative_watch ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""} ${SORT_SQL}`,
  ).all(...params) as LegislativeRow[];
  if (filters.sector !== undefined) {
    rows = rows.filter((r) => parseColumn(r.impact_sectors).includes(filters.sector as string));
  }
  if (filters.ticker !== undefined) {
    rows = rows.filter((r) => parseColumn(r.impact_tickers).includes(filters.ticker as string));
  }
  return rows;
}

const parseColumn = (raw: string | null): string[] =>
  raw === null ? [] : raw.split(",").map((s) => s.trim()).filter((s) => s !== "");

export function getLegislation(
  db: Database.Database,
  id: number,
): { item: LegislativeRow; impact: LegislativeImpact; history: LegislativeStageHistory[] } | null {
  const item = rowOf(db, id);
  if (!item) return null;
  const history = db.prepare(
    "SELECT * FROM legislative_stage_history WHERE legislation_id = ? ORDER BY id",
  ).all(id) as LegislativeStageHistory[];
  return { item, impact: mapLegislationToImpact(item), history };
}

/** Idempotent upsert into `forecasts` (source='legislation', author='leg:<id>'). */
export function syncForecastBook(db: Database.Database, row: LegislativeRow): void {
  if (row.stage !== "signed" || row.effective_date === null) return;
  const author = `leg:${row.id}`;
  const existing = db.prepare(
    "SELECT id FROM forecasts WHERE source = ? AND author = ?",
  ).get(FORECAST_SOURCE, author) as { id: number } | undefined;
  const madeAt = nowIso();
  const horizonDays = Math.max(0, Math.round(
    (Date.parse(`${row.effective_date}T00:00:00Z`) - Date.parse(madeAt)) / 86_400_000,
  ));
  if (existing) {
    db.prepare(
      "UPDATE forecasts SET probability = ?, target_date = ?, notes = ?, horizon_days = ? WHERE id = ?",
    ).run(row.probability, row.effective_date, row.title, horizonDays, existing.id);
    return;
  }
  db.prepare(
    `INSERT INTO forecasts (metric, source, author, target_date, predicted_value,
       direction, probability, made_at, horizon_days, notes)
     VALUES ('event', ?, ?, ?, 1, NULL, ?, ?, ?, ?)`,
  ).run(FORECAST_SOURCE, author, row.effective_date, row.probability, madeAt, horizonDays, row.title);
}

function insertHistory(
  db: Database.Database,
  legislationId: number,
  fromStage: LegalStage | null,
  toStage: LegalStage,
  stageDate: string,
  note: string | null,
): void {
  db.prepare(
    `INSERT INTO legislative_stage_history
       (legislation_id, from_stage, to_stage, stage_date, changed_at, note)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(legislationId, fromStage, toStage, stageDate, nowIso(), note);
}

const VALUE_SQL = `title, source_name, source_url, stage, stage_date, probability,
  effective_date, date_unconfirmed, importance, impact_sectors, impact_tickers, impact_rules, notes`;

// UPDATE не трогает `source_name` и `code`: они вне контракта POST (P1-5 ревью) —
// при обновлении записи существующие значения сохраняются.
const UPDATE_SQL = `UPDATE legislative_watch SET title = ?, source_url = ?,
  stage = ?, stage_date = ?, probability = ?, effective_date = ?, date_unconfirmed = ?,
  importance = ?, impact_sectors = ?, impact_tickers = ?, impact_rules = ?, notes = ?,
  updated_at = ? WHERE id = ?`;

const INSERT_SQL = `INSERT INTO legislative_watch
  (title, source_name, source_url, stage, stage_date, probability, effective_date,
   date_unconfirmed, importance, impact_sectors, impact_tickers, impact_rules, notes,
   created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function bindValues(input: ValidatedLegislation): unknown[] {
  return [
    input.title, input.source_url, input.stage, input.stage_date, input.probability,
    input.effective_date, input.date_unconfirmed, input.importance,
    input.impact_sectors, input.impact_tickers, input.impact_rules, input.notes,
  ];
}

/** Create or update (when `id` passed) inside a transaction + history + forecast sync. */
export function upsertLegislation(
  db: Database.Database,
  input: ValidatedLegislation,
  id?: number,
): LegislationWithImpact {
  const apply = db.transaction((): LegislativeRow => {
    let item: LegislativeRow;
    if (id !== undefined) {
      const from = rowOf(db, id);
      if (!from) throw new Error("not_found");
      db.prepare(UPDATE_SQL).run(...bindValues(input), nowIso(), id);
      if (from.stage !== input.stage) {
        insertHistory(db, id, from.stage, input.stage, input.stage_date, input.notes);
      }
      item = rowOf(db, id) as LegislativeRow;
    } else {
      // source_name вне контракта POST — вставляется как NULL (P1-5), позиция 2.
      const bv = bindValues(input);
      const info = db.prepare(INSERT_SQL)
        .run(bv[0], null, ...bv.slice(1), nowIso(), nowIso());
      const newId = Number(info.lastInsertRowid);
      insertHistory(db, newId, null, input.stage, input.stage_date, input.notes);
      item = rowOf(db, newId) as LegislativeRow;
    }
    // Идемпотентная запись в `forecasts` — внутри той же транзакции (ТЗ §3, P1-3).
    syncForecastBook(db, item);
    return item;
  });
  const item = apply();
  return { item, impact: mapLegislationToImpact(item) };
}

/** Transactional stage transition (ТЗ §3 `POST /api/legislation/:id/stage`). */
export function transitionStage(
  db: Database.Database,
  id: number,
  patch: ValidatedStagePatch,
  note: string | null,
): LegislationWithImpact | null {
  const from = rowOf(db, id);
  if (!from) return null;
  const apply = db.transaction((): LegislativeRow => {
    db.prepare(
      `UPDATE legislative_watch SET stage = ?, stage_date = ?, probability = ?,
         effective_date = ?, date_unconfirmed = ?, updated_at = ? WHERE id = ?`,
    ).run(
      patch.stage, patch.stage_date, patch.probability, patch.effective_date,
      patch.date_unconfirmed, nowIso(), id,
    );
    insertHistory(db, id, from.stage, patch.stage, patch.stage_date, note);
    const item = rowOf(db, id) as LegislativeRow;
    syncForecastBook(db, item);
    return item;
  });
  const item = apply();
  return { item, impact: mapLegislationToImpact(item) };
}

export function deleteLegislation(db: Database.Database, id: number): boolean {
  const apply = db.transaction((): boolean => {
    const info = db.prepare("DELETE FROM legislative_watch WHERE id = ?").run(id);
    if (info.changes === 0) return false;
    db.prepare("DELETE FROM legislative_stage_history WHERE legislation_id = ?").run(id);
    return true;
  });
  return apply();
}

/** Active rows for the sector traffic-light horizon (ТЗ §4.2). */
export function activeLegislationRows(db: Database.Database): LegislativeRow[] {
  return db.prepare(
    `SELECT ${COLUMNS} FROM legislative_watch
     WHERE stage NOT IN ('rejected', 'in_force') ${SORT_SQL}`,
  ).all() as LegislativeRow[];
}

export function legislationFreshness(
  db: Database.Database,
  todayIso: string,
): LegislationFreshness {
  const rows = db.prepare("SELECT updated_at, stage_date FROM legislative_watch").all() as
    Array<Pick<LegislativeRow, "updated_at" | "stage_date">>;
  return computeLastUpdatedDays(rows, todayIso);
}
