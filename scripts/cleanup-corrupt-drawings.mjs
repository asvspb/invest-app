#!/usr/bin/env node
/**
 * @fileoverview One-off cleanup of the corrupted drawing anchors (dates far in the
 * future, e.g. 2042 / 2115). The database is never touched on start-up and there is
 * no auto-migration: this script lists the candidates and, with --apply, deletes
 * only the drawings whose anchor is beyond CORRUPT_DATE_THRESHOLD.
 *
 * Usage:
 *   node scripts/cleanup-corrupt-drawings.mjs --dry-run [--db <path>]   # only print (default)
 *   node scripts/cleanup-corrupt-drawings.mjs --apply --db <copy> --confirm-delete
 *   node scripts/cleanup-corrupt-drawings.mjs --apply --db <copy> --confirm-delete --allow-no-backup
 *
 * INC-002 guard: --apply разрешён ТОЛЬКО на копии БД (--db <path>, не живая data/invest.db),
 * строго с явным --confirm-delete и свежим бэкапом живой БД (если не --allow-no-backup).
 *
 * Env: DATA_DIR (default "data"), BACKUP_DIR (default "backups"),
 *      CHART_API (default "http://127.0.0.1:7777") — the same source as /api/chart.
 */

import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const DATA_DIR = process.env.DATA_DIR ?? "data";
const BACKUP_DIR = process.env.BACKUP_DIR ?? "backups";
const CHART_API = process.env.CHART_API ?? "http://127.0.0.1:7777";
const SOURCE = path.resolve(DATA_DIR, "invest.db");
/**
 * Порог совпадает с серверным правилом `MAX_FUTURE_DAYS = MAX_PROJECTION_DAYS`
 * (`server/chart-drawings.ts` ← `src/shared/chart-drawings-projection.ts`):
 * после фичи проекции канала вправо сервер принимает якоря до 10 лет (3650 дней);
 * якорь дальше — признак битых данных (раньше давало 2042/2115).
 */
const MAX_FUTURE_DAYS = 3650;
const MS_PER_DAY = 86_400_000;
const CORRUPT_DATE_THRESHOLD = new Date(Date.now() + MAX_FUTURE_DAYS * MS_PER_DAY).toISOString().slice(0, 10);
const FETCH_TIMEOUT_MS = 15_000;

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const DRY_RUN = args.includes("--dry-run") || !APPLY;
const ALLOW_NO_BACKUP = args.includes("--allow-no-backup");
const CONFIRM_DELETE = args.includes("--confirm-delete");
const dbArgIndex = args.indexOf("--db");
const DB_ARG = dbArgIndex >= 0 ? args[dbArgIndex + 1] : undefined;
const DB_PATH = path.resolve(DB_ARG ?? SOURCE);

function fail(message, code = 1) {
  console.error(`cleanup failed: ${message}`);
  process.exit(code);
}

if (dbArgIndex >= 0 && (!DB_ARG || DB_ARG.startsWith("--"))) fail("--db requires a path");
if (!fs.existsSync(DB_PATH)) fail(`database not found: ${DB_PATH}`);

/** Last bar of the D series of a ticker — the same source as the server's /api/chart. */
async function lastBarDate(ticker) {
  const url = `${CHART_API}/api/chart?ticker=${encodeURIComponent(ticker)}&tf=D`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) return { date: null, note: `HTTP ${res.status}` };
    const body = await res.json();
    const points = Array.isArray(body?.points) ? body.points : [];
    const last = points[points.length - 1];
    return { date: typeof last?.date === "string" ? last.date : null, note: "" };
  } catch (error) {
    return { date: null, note: error.message };
  }
}

/** A fresh backup of the database — required before --apply. */
function hasFreshBackup() {
  if (!fs.existsSync(BACKUP_DIR)) return false;
  const dbMtime = fs.statSync(SOURCE).mtimeMs;
  return fs
    .readdirSync(BACKUP_DIR)
    .filter((name) => /^invest-.*\.db$/.test(name))
    .some((name) => fs.statSync(path.join(BACKUP_DIR, name)).mtimeMs >= dbMtime);
}

const db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
const rows = db.prepare("SELECT id, ticker, tool_type, points_json FROM chart_drawings").all();
db.close();

const tickers = [...new Set(rows.map((row) => row.ticker))];
const ranges = new Map();
for (const ticker of tickers) ranges.set(ticker, await lastBarDate(ticker));

const candidates = [];
const skipped = [];
for (const row of rows) {
  let points = [];
  try {
    points = JSON.parse(row.points_json);
  } catch {
    points = [];
  }
  const dates = Array.isArray(points)
    ? points.map((p) => (typeof p?.time === "string" ? p.time : "")).filter(Boolean)
    : [];
  const broken = dates.filter((date) => date > CORRUPT_DATE_THRESHOLD);
  if (broken.length === 0) continue;
  const range = ranges.get(row.ticker);
  if (!range?.date) skipped.push(`${row.id} ${row.ticker} (${range?.note || "нет данных"})`);
  candidates.push({ id: row.id, ticker: row.ticker, tool: row.tool_type, dates, lastBar: range?.date ?? null });
}

console.log(`db: ${DB_PATH}${DB_PATH === SOURCE ? " (live)" : " (copy)"}`);
console.log(`drawings: ${rows.length}, tickers: ${tickers.length}, candidates: ${candidates.length}`);
console.log(`threshold: anchor date > ${CORRUPT_DATE_THRESHOLD}`);
if (skipped.length > 0) console.log(`no bar range for: ${skipped.join(", ")}`);
console.log("id | ticker | tool | dates | lastBarDate");
for (const item of candidates) {
  console.log(`${item.id} | ${item.ticker} | ${item.tool} | ${item.dates.join(", ")} | ${item.lastBar ?? "?"}`);
}

if (DRY_RUN) {
  console.log("dry run — nothing was changed");
  process.exit(0);
}

// INC-002-A/B: --apply только с явным подтверждением и только на копии БД (живую не трогаем).
if (!CONFIRM_DELETE) {
  fail("--apply requires explicit --confirm-delete (dry-run first and inspect the candidate list)");
}
if (DB_PATH === SOURCE) {
  fail(`--apply on live DB is forbidden: copy the DB and pass --db <copy> (target=${DB_PATH})`);
}
if (!hasFreshBackup() && !ALLOW_NO_BACKUP) {
  fail(`no fresh backup in ${BACKUP_DIR} — run "npm run db:backup" first (or pass --allow-no-backup)`);
}

const writable = new Database(DB_PATH, { fileMustExist: true });
const remove = writable.prepare("DELETE FROM chart_drawings WHERE id = ?");
writable.transaction(() => {
  for (const item of candidates) remove.run(item.id);
})();
writable.close();
console.log(`deleted ${candidates.length} drawings`);
