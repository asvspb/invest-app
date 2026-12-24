#!/usr/bin/env node
/**
 * INC-002: аудит и ручная очистка объёмов внешних тикеров в chart_candles_daily.
 * По умолчанию --dry-run (read-only). Запись — только --apply --confirm-apply --ticker <t>.
 * Живую data/invest.db чистит владелец по чек-листу ТЗ (после pnpm db:backup).
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const TICKERS = {
  xauusd: { volume: true }, xagusd: { volume: true }, xptusd: { volume: true }, "hg.f": { volume: true },
  "cb.f": { volume: true }, "cl.f": { volume: true }, "dx.f": { volume: false },
  "btc.v": { volume: true, allowSunday: true }, // крипта торгуется 24/7 — воскресные бары норма
};
const BACKUP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function parseArgs(argv) {
  const args = { dryRun: true, apply: false, confirmApply: false, skipBackupCheck: false, db: "data/invest.db", ticker: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--dry-run") args.dryRun = true;
    else if (a === "--apply") { args.apply = true; args.dryRun = false; }
    else if (a === "--confirm-apply") args.confirmApply = true;
    else if (a === "--skip-backup-check") args.skipBackupCheck = true;
    else if (a === "--db") args.db = argv[++i] ?? "";
    else if (a === "--ticker") args.ticker = argv[++i] ?? null;
    else { console.error(`[repair] unknown argument: ${a}`); process.exit(1); }
  }
  return args;
}

function openDb(dbPath) {
  if (!fs.existsSync(dbPath)) {
    console.error(`[repair] database not found: ${dbPath}`);
    process.exit(1);
  }
  return new Database(dbPath, { readonly: true });
}

function tickerStats(db, ticker) {
  const rows = db.prepare(
    "SELECT source, COUNT(*) n, MIN(trade_date) minD, MAX(trade_date) maxD,"
    + " SUM(CASE WHEN volume IS NULL OR volume <= 0 THEN 1 ELSE 0 END) missing,"
    + " SUM(CASE WHEN volume > 0 THEN 1 ELSE 0 END) withVol"
    + " FROM chart_candles_daily WHERE ticker = ? GROUP BY source ORDER BY source",
  ).all(ticker);
  const maxDate = db.prepare("SELECT MAX(trade_date) maxD FROM chart_candles_daily WHERE ticker = ?").get(ticker)?.maxD ?? null;
  const sundayBars = db.prepare(
    "SELECT COUNT(*) n FROM chart_candles_daily WHERE ticker = ? AND strftime('%w', trade_date) = '0'",
  ).get(ticker).n;
  let last365 = { total: 0, missing: 0 };
  if (maxDate) {
    const since = db.prepare("SELECT date(?, '-365 day') d").get(maxDate).d;
    last365 = db.prepare(
      "SELECT COUNT(*) total, SUM(CASE WHEN volume IS NULL OR volume <= 0 THEN 1 ELSE 0 END) missing"
      + " FROM chart_candles_daily WHERE ticker = ? AND trade_date >= ?",
    ).get(ticker, since ?? "0000-00-00");
  }
  const total = rows.reduce((sum, r) => sum + r.n, 0);
  const allMissing = rows.reduce((sum, r) => sum + r.missing, 0);
  return { rows, total, allMissing, sundayBars, last365 };
}

function verdictOf(ticker, st) {
  if (st.total === 0) return "OK";
  const volumeExpected = TICKERS[ticker].volume;
  if (st.rows.length > 1) return "MIXED_SOURCES";
  if (volumeExpected && st.allMissing > 0) return "MISSING_VOLUME";
  if (st.sundayBars > 0 && TICKERS[ticker].allowSunday !== true) return "SUNDAY_BARS";
  return volumeExpected ? "OK" : "OK (index)";
}

function dryRun(db) {
  console.log("[repair-external-volumes] dry-run (read-only)");
  for (const [ticker, meta] of Object.entries(TICKERS)) {
    const st = tickerStats(db, ticker);
    const verdict = verdictOf(ticker, st);
    const pct = st.last365.total > 0 ? Math.round((st.last365.missing / st.last365.total) * 100) : 0;
    console.log(`${ticker}: ${verdict} | rows=${st.total} sources=${st.rows.length} sundayBars=${st.sundayBars}`
      + ` last365Missing=${st.last365.missing}/${st.last365.total} (${pct}%)${meta.volume ? "" : " [index]"}`);
    for (const r of st.rows) {
      console.log(`  ${r.source}: rows=${r.n} ${r.minD}..${r.maxD} missing=${r.missing} withVolume=${r.withVol}`);
    }
  }
}

function freshBackupExists(cwd) {
  // Совместимость: BACKUP_DIR (как scripts/backup-db.mjs), backups/ и старый data/backups/.
  const dirs = [
    process.env.BACKUP_DIR ? path.resolve(cwd, process.env.BACKUP_DIR) : null,
    path.join(cwd, "backups"),
    path.join(cwd, "data", "backups"),
  ].filter(Boolean);
  const now = Date.now();
  return dirs.some((dir) => {
    if (!fs.existsSync(dir)) return false;
    return fs.readdirSync(dir).some((name) => {
      if (!/^invest-.*\.db$/.test(name)) return false;
      try { return now - fs.statSync(path.join(dir, name)).mtimeMs <= BACKUP_MAX_AGE_MS; } catch { return false; }
    });
  });
}

function applyCleanup(dbPath, ticker, skipBackupCheck, cwd) {
  if (!ticker || !Object.prototype.hasOwnProperty.call(TICKERS, ticker)) {
    console.error(`[repair] --apply requires --ticker <${Object.keys(TICKERS).join("|")}>`);
    process.exit(1);
  }
  if (!skipBackupCheck && !freshBackupExists(cwd)) {
    console.error("[repair] fresh backup in backups/ (younger than 24h) not found — run pnpm db:backup first");
    process.exit(1);
  }
  const db = new Database(dbPath);
  try {
    const write = db.transaction(() => {
      const candles = db.prepare("DELETE FROM chart_candles_daily WHERE ticker = ?").run(ticker).changes;
      const meta = db.prepare("DELETE FROM chart_feed_meta WHERE ticker = ?").run(ticker).changes;
      return { candles, meta };
    });
    const removed = write();
    console.log(`[repair] ${ticker}: removed chart_candles_daily=${removed.candles} chart_feed_meta=${removed.meta}`);
    console.log(`[repair] refill: curl -s "http://localhost:7777/api/chart?ticker=${ticker}&tf=D&refresh=1" | head -c 300`);
  } finally {
    db.close();
  }
}

const args = parseArgs(process.argv.slice(2));
if (args.apply) {
  if (!args.confirmApply) {
    console.error("[repair] --apply requires --confirm-apply");
    process.exit(1);
  }
  applyCleanup(args.db, args.ticker, args.skipBackupCheck, process.cwd());
} else {
  const db = openDb(args.db);
  try { dryRun(db); } finally { db.close(); }
}
