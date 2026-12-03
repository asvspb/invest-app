#!/usr/bin/env node
/**
 * @fileoverview Consistent SQLite backup for the portfolio ledger and forecast book.
 * Uses better-sqlite3's online backup API (WAL-safe), verifies integrity of both the
 * source and the copy, then prunes old backups.
 *
 * Usage: node scripts/backup-db.mjs
 * Env: DATA_DIR (default "data"), BACKUP_DIR (default "backups"), BACKUP_KEEP (default 30).
 */

import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const DATA_DIR = process.env.DATA_DIR ?? "data";
const SOURCE = path.join(DATA_DIR, "invest.db");
const BACKUP_DIR = process.env.BACKUP_DIR ?? "backups";
const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP) || 30);

function fail(message, code) {
  console.error(`backup failed: ${message}`);
  process.exit(code);
}

if (!fs.existsSync(SOURCE)) fail(`source database not found: ${SOURCE}`, 1);

const source = new Database(SOURCE, { readonly: true, fileMustExist: true });
const sourceCheck = source.pragma("integrity_check", { simple: true });
if (sourceCheck !== "ok") {
  source.close();
  fail(`source integrity_check: ${sourceCheck}`, 2);
}

fs.mkdirSync(BACKUP_DIR, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const target = path.join(BACKUP_DIR, `invest-${stamp}.db`);

try {
  await source.backup(target);
} catch (error) {
  source.close();
  fail(`copy failed: ${error.message}`, 3);
}
source.close();

const copy = new Database(target, { readonly: true, fileMustExist: true });
const copyCheck = copy.pragma("integrity_check", { simple: true });
copy.close();
for (const suffix of ["-wal", "-shm"]) {
  fs.rmSync(`${target}${suffix}`, { force: true });
}
if (copyCheck !== "ok") {
  fs.rmSync(target, { force: true });
  fail(`backup integrity_check: ${copyCheck}`, 4);
}

const files = fs.readdirSync(BACKUP_DIR)
  .filter((name) => /^invest-.*\.db$/.test(name))
  .sort();
while (files.length > KEEP) {
  fs.rmSync(path.join(BACKUP_DIR, files.shift()), { force: true });
}

const sizeMb = (fs.statSync(target).size / (1024 * 1024)).toFixed(2);
console.log(`backup ok: ${target} (${sizeMb} MB); kept ${files.length}/${KEEP}`);
