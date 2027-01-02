/**
 * @fileoverview Хранилище календаря (ТЗ-2 §3.1): CRUD `calendar_manual_events` и
 * SWR-кеш `calendar_sync_cache`. Валидный кеш НИКОГДА не перезаписывается пустым
 * массивом или ошибкой парсера (§5); фоновое обновление — inFlight-дедуп.
 */

import type Database from "better-sqlite3";
import { parseCsvList } from "../src/shared/legislation-types";
import type { CalendarEvent } from "../src/shared/calendar-types";
import type { SectorKey } from "../src/shared/sector-rules";

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface ManualEventInput {
  overrideEventId: string | null;
  eventDate: string;
  timeMsk: string | null;
  eventType: string;
  importance: string;
  status: string;
  unconfirmed: boolean;
  movedFromDate: string | null;
  title: string;
  details: string | null;
  tickers: string[];
  sectors: string[];
  impactRules: string[];
  sourceName: string;
  sourceUrl: string | null;
  forecast: string | null;
  actual: string | null;
  previous: string | null;
}

export interface ManualEventRow {
  id: number;
  override_event_id: string | null;
  event_date: string;
  time_msk: string | null;
  event_type: string;
  importance: string;
  status: string;
  unconfirmed: number;
  moved_from_date: string | null;
  title: string;
  details: string | null;
  tickers: string | null;
  sectors: string | null;
  impact_rules: string | null;
  source_name: string;
  source_url: string | null;
  forecast: string | null;
  actual: string | null;
  previous: string | null;
}

const COLUMNS = `id, override_event_id, event_date, time_msk, event_type, importance, status,
  unconfirmed, moved_from_date, title, details, tickers, sectors, impact_rules,
  source_name, source_url, forecast, actual, previous`;

function rowToEvent(row: ManualEventRow): CalendarEvent {
  const isOverride = row.override_event_id !== null;
  return {
    id: isOverride ? row.override_event_id! : `manual:${row.id}`,
    date: row.event_date,
    timeMsk: row.time_msk,
    timezone: "Europe/Moscow",
    type: row.event_type as CalendarEvent["type"],
    category: manualCategoryOf(row.event_type),
    importance: row.importance as CalendarEvent["importance"],
    status: row.status as CalendarEvent["status"],
    unconfirmed: row.unconfirmed === 1,
    movedFromDate: row.moved_from_date,
    title: row.title,
    details: row.details,
    tickers: parseCsvList(row.tickers),
    sectors: parseCsvList(row.sectors) as SectorKey[],
    impactRules: parseCsvList(row.impact_rules) as CalendarEvent["impactRules"],
    sourceKind: "manual",
    sourceName: row.source_name || "Вручную",
    sourceUrl: row.source_url,
    forecast: row.forecast,
    actual: row.actual,
    previous: row.previous,
    recordDate: null,
    manualId: row.id,
  };
}

/** Категория ручного события — по типу (ТЗ-2 §4.1 «карточка события»). */
function manualCategoryOf(type: string): CalendarEvent["category"] {
  if (type.startsWith("bond_") || type === "ldv_date") return "bonds";
  if (type.startsWith("dividend_")) return "dividends";
  if (type.startsWith("cbr_") || type === "rosstat_cpi") return "dkp";
  if (type.startsWith("moex_")) return "moex";
  if (type === "tax_deadline" || type === "legislation") return "legislation";
  return "corporate";
}

export function listManualEvents(db: Database.Database): CalendarEvent[] {
  const rows = db.prepare(
    `SELECT ${COLUMNS} FROM calendar_manual_events ORDER BY event_date ASC, id ASC`,
  ).all() as ManualEventRow[];
  return rows.map(rowToEvent);
}

function insertValues(input: ManualEventInput, nowIso: string): unknown[] {
  return [
    input.overrideEventId, input.eventDate, input.timeMsk, input.eventType, input.importance,
    input.status, input.unconfirmed ? 1 : 0, input.movedFromDate, input.title, input.details,
    input.tickers.join(","), input.sectors.join(","), input.impactRules.join(","),
    input.sourceName, input.sourceUrl, input.forecast, input.actual, input.previous, nowIso, nowIso,
  ];
}

export function createManualEvent(db: Database.Database, input: ManualEventInput): CalendarEvent {
  const nowIso = new Date().toISOString();
  // Идемпотентный оверрайд: повторный POST с тем же override_event_id — UPDATE, не 500 (P1-4в).
  if (input.overrideEventId !== null) {
    const existing = db.prepare(
      "SELECT id FROM calendar_manual_events WHERE override_event_id = ?",
    ).get(input.overrideEventId) as { id: number } | undefined;
    if (existing !== undefined) {
      return updateManualEvent(db, existing.id, input) as CalendarEvent;
    }
  }
  const info = db.prepare(
    `INSERT INTO calendar_manual_events
       (override_event_id, event_date, time_msk, event_type, importance, status, unconfirmed,
        moved_from_date, title, details, tickers, sectors, impact_rules, source_name,
        source_url, forecast, actual, previous, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(...insertValues(input, nowIso));
  const row = db.prepare(
    `SELECT ${COLUMNS} FROM calendar_manual_events WHERE id = ?`,
  ).get(info.lastInsertRowid) as ManualEventRow;
  return rowToEvent(row);
}

const UPDATE_SQL = `UPDATE calendar_manual_events SET override_event_id = ?, event_date = ?,
  time_msk = ?, event_type = ?, importance = ?, status = ?, unconfirmed = ?, moved_from_date = ?,
  title = ?, details = ?, tickers = ?, sectors = ?, impact_rules = ?, source_name = ?,
  source_url = ?, forecast = ?, actual = ?, previous = ?, updated_at = ? WHERE id = ?`;

export function updateManualEvent(db: Database.Database, id: number, input: ManualEventInput): CalendarEvent | null {
  const values = insertValues(input, new Date().toISOString());
  // insertValues завершается created_at+updated_at; UPDATE не трогает created_at.
  const info = db.prepare(UPDATE_SQL)
    .run(...values.slice(0, 18), values[19], id);
  if (info.changes === 0) return null;
  return rowToEvent(db.prepare(
    `SELECT ${COLUMNS} FROM calendar_manual_events WHERE id = ?`,
  ).get(id) as ManualEventRow);
}

export function deleteManualEvent(db: Database.Database, id: number): boolean {
  return db.prepare("DELETE FROM calendar_manual_events WHERE id = ?").run(id).changes > 0;
}

export function getManualEvent(db: Database.Database, id: number): ManualEventRow | undefined {
  return db.prepare(`SELECT ${COLUMNS} FROM calendar_manual_events WHERE id = ?`)
    .get(id) as ManualEventRow | undefined;
}

// --- calendar_sync_cache (SWR) ---

export interface CacheSnapshot {
  sourceKey: string;
  events: CalendarEvent[];
  fetchedAt: string;
  lastError: string | null;
}

function parsePayload(sourceKey: string, fetchedAt: string, lastError: string | null, raw: string): CacheSnapshot {
  try {
    const events = JSON.parse(raw) as CalendarEvent[];
    return { sourceKey, events: Array.isArray(events) ? events : [], fetchedAt, lastError };
  } catch {
    return { sourceKey, events: [], fetchedAt, lastError: "corrupted payload" };
  }
}

export function readSyncCache(db: Database.Database, sourceKey: string): CacheSnapshot | null {
  const row = db.prepare(
    "SELECT payload_json, fetched_at, last_error FROM calendar_sync_cache WHERE source_key = ?",
  ).get(sourceKey) as { payload_json: string; fetched_at: string; last_error: string | null } | undefined;
  if (row === undefined) return null;
  return parsePayload(sourceKey, row.fetched_at, row.last_error, row.payload_json);
}

/** Протухло ли «свежее» значение кеша по TTL. */
export function isCacheFresh(snapshot: CacheSnapshot, nowMs: number): boolean {
  return nowMs - Date.parse(snapshot.fetchedAt) < CACHE_TTL_MS;
}

/**
 * Запись валидного кеша (§5): пустой массив НЕ перезаписывает существующее значение —
 * возврат false сигнализирует «источник сломан» (существующий payload остаётся).
 */
export function saveSyncCache(db: Database.Database, sourceKey: string, events: CalendarEvent[]): boolean {
  if (events.length === 0) return false;
  db.prepare(
    `INSERT INTO calendar_sync_cache (source_key, payload_json, fetched_at, last_error)
     VALUES (?, ?, ?, NULL)
     ON CONFLICT(source_key) DO UPDATE SET payload_json = excluded.payload_json,
       fetched_at = excluded.fetched_at, last_error = NULL`,
  ).run(sourceKey, JSON.stringify(events), new Date().toISOString());
  return true;
}

/** Фиксация ошибки источника без перезаписи payload (health-индикатор панели). */
export function markSyncError(db: Database.Database, sourceKey: string, error: string): void {
  db.prepare(
    `INSERT INTO calendar_sync_cache (source_key, payload_json, fetched_at, last_error)
     VALUES (?, '[]', ?, ?)
     ON CONFLICT(source_key) DO UPDATE SET last_error = excluded.last_error`,
  ).run(sourceKey, new Date().toISOString(), error.slice(0, 300));
}
