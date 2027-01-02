#!/usr/bin/env node
/**
 * Idempotent seed of LW-001 (363-ФЗ) into legislative_watch (ТЗ spec-legislative-watch §5.3).
 * Usage: node scripts/seed-legislation-lw001.mjs --db <path> [--confirm-apply]
 * Default --db is data/invest.db; writing to the live DB requires --confirm-apply.
 * Run twice → still 1 record and exactly 2 history rows (L9).
 */

import { createRequire } from "node:module";
import { existsSync, copyFileSync } from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");

const args = process.argv.slice(2);
const dbArg = args.indexOf("--db");
const DB_PATH = path.resolve(
  process.cwd(),
  dbArg !== -1 && args[dbArg + 1] ? args[dbArg + 1] : "data/invest.db",
);
const CONFIRM = args.includes("--confirm-apply");
// P2-10: живая БД распознаётся по абсолютному пути при любом написании (./, relative, ~).
const LIVE_DB = path.resolve(process.cwd(), "data/invest.db");
const IS_TMP = DB_PATH.startsWith(path.resolve("/tmp")) || /(^|[/-])test/.test(path.basename(DB_PATH));

if (!existsSync(DB_PATH)) {
  console.error(`[seed-lw001] DB not found: ${DB_PATH}`);
  console.error("[seed-lw001] скрипт работает на существующем файле БД приложения "
    + "(схему legislative_watch создаёт сам; пустую копию сделайте через pnpm db:backup или sqlite3).");
  process.exit(1);
}

// Защита живой БД: подтверждение обязательно (правило INC-002).
if (DB_PATH === LIVE_DB && !CONFIRM) {
  console.error("[seed-lw001] отказ: для записи в живую data/invest.db нужен --confirm-apply.");
  console.error("[seed-lw001] для проверки используйте копию: --db /tmp/test.db");
  process.exit(2);
}
if (!CONFIRM && !IS_TMP) {
  console.error(`[seed-lw001] отказ: путь ${DB_PATH} не похож на тестовый; нужен --confirm-apply.`);
  process.exit(2);
}

if (CONFIRM && DB_PATH === LIVE_DB && !process.env.SEED_LW001_ALLOW_LIVE) {
  copyFileSync(DB_PATH, `${DB_PATH}.bak-lw001`);
  console.log(`[seed-lw001] живая БД: сделана копия ${DB_PATH}.bak-lw001`);
}

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");

// Схема идемпотентна (как applyLegislationSchema) — скрипт работает и на пустой /tmp-копии.
db.exec(`
CREATE TABLE IF NOT EXISTS legislative_watch (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, title TEXT NOT NULL,
  source_name TEXT, source_url TEXT NOT NULL, stage TEXT NOT NULL, stage_date TEXT NOT NULL,
  probability REAL, effective_date TEXT, date_unconfirmed INTEGER NOT NULL DEFAULT 0,
  importance TEXT NOT NULL DEFAULT 'high', impact_sectors TEXT, impact_tickers TEXT,
  impact_rules TEXT, notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_leg_stage ON legislative_watch(stage, stage_date);
CREATE INDEX IF NOT EXISTS idx_leg_effective ON legislative_watch(effective_date);
CREATE TABLE IF NOT EXISTS legislative_stage_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, legislation_id INTEGER NOT NULL, from_stage TEXT,
  to_stage TEXT NOT NULL, stage_date TEXT NOT NULL, changed_at TEXT NOT NULL, note TEXT);
CREATE INDEX IF NOT EXISTS idx_leg_hist_lid ON legislative_stage_history(legislation_id, id);
`);

const ROW = {
  code: "LW-001",
  title: "Федеральный закон № 363-ФЗ от 30.11.2026: прогрессивная шкала НДФЛ (13–22%) "
    + "на пассивные доходы (вклады, купоны, дивиденды, прибыль по ЦБ/ПФИ) с 01.01.2027",
  source_name: "363-ФЗ / pravo.gov.ru",
  source_url: "https://pravo.gov.ru/",
  stage: "in_force",
  stage_date: "2027-01-01",
  probability: 1.0,
  effective_date: "2027-01-01",
  date_unconfirmed: 0,
  importance: "high",
  impact_sectors: "finance",
  impact_rules: "ndfl_rate,ndfl_scale_2027,deposit_tax,zipif_tax",
  notes: "TD-25 закрыт 04.12.2026 (шкала 363-ФЗ подтверждена двумя источниками). "
    + "Вклады: банк удерживает 13% при выплате, ФНС пересчитывает (ст. 214.2 НК РФ). "
    + "ЗПИФ для квалинвесторов: 15% на уровне УК. "
    + "Перевод рублёвых «Облигаций» на шкалу 2027 — отдельная задача кодеру (ruleUpdateTask).",
};

const HISTORY = [
  { from_stage: null, to_stage: "signed", stage_date: "2026-11-30" },
  { from_stage: "signed", to_stage: "in_force", stage_date: "2027-01-01" },
];

const apply = db.transaction(() => {
  let id;
  const existing = db.prepare("SELECT id FROM legislative_watch WHERE code = ?").get(ROW.code);
  const now = new Date().toISOString();
  if (existing) {
    id = existing.id;
    const setSql = Object.keys(ROW).map((k) => `${k} = ?`).join(", ");
    db.prepare(`UPDATE legislative_watch SET ${setSql}, updated_at = ? WHERE id = ?`)
      .run(...Object.values(ROW), now, id);
  } else {
    const cols = Object.keys(ROW);
    const info = db.prepare(
      `INSERT INTO legislative_watch (${cols.join(", ")}, created_at, updated_at)
       VALUES (${cols.map(() => "?").join(", ")}, ?, ?)`,
    ).run(...Object.values(ROW), now, now);
    id = Number(info.lastInsertRowid);
  }
  for (const h of HISTORY) {
    const dup = db.prepare(
      "SELECT 1 FROM legislative_stage_history WHERE legislation_id = ? AND to_stage = ? AND stage_date = ?",
    ).get(id, h.to_stage, h.stage_date);
    if (!dup) {
      db.prepare(
        `INSERT INTO legislative_stage_history
         (legislation_id, from_stage, to_stage, stage_date, changed_at) VALUES (?, ?, ?, ?, ?)`,
      ).run(id, h.from_stage, h.to_stage, h.stage_date, now);
    }
  }
  return id;
});

const id = apply();
const rows = db.prepare("SELECT COUNT(*) AS n FROM legislative_watch WHERE code = 'LW-001'").get();
const hist = db.prepare(
  "SELECT COUNT(*) AS n FROM legislative_stage_history WHERE legislation_id = ?",
).get(id);
console.log(`[seed-lw001] ok: rows=${rows.n}, history=${hist.n}, id=${id}, db=${DB_PATH}`);
db.close();
