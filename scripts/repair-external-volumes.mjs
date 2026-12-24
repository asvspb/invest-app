#!/usr/bin/env node
/**
 * INC-002: аудит и ручная очистка объёмов внешних тикеров в chart_candles_daily.
 * По умолчанию --dry-run (read-only). Запись — только --apply --confirm-apply --ticker <t>
 * (с preflight /api/chart/probe, если не указан --allow-manual-provider/--skip-preflight).
 * Точечный откат: --restore-ticker <t> --from-backup <file> --apply --confirm-apply.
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
  const args = {
    dryRun: true, apply: false, confirmApply: false, skipBackupCheck: false,
    allowManualProvider: false, skipPreflight: false, db: "data/invest.db", ticker: null,
    probeUrl: null, restoreTicker: null, fromBackup: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--dry-run") args.dryRun = true;
    else if (a === "--apply") { args.apply = true; args.dryRun = false; }
    else if (a === "--confirm-apply") args.confirmApply = true;
    else if (a === "--skip-backup-check") args.skipBackupCheck = true;
    else if (a === "--allow-manual-provider") args.allowManualProvider = true;
    else if (a === "--skip-preflight") args.skipPreflight = true;
    else if (a === "--probe-url") args.probeUrl = argv[++i] ?? "";
    else if (a === "--restore-ticker") args.restoreTicker = argv[++i] ?? null;
    else if (a === "--from-backup") args.fromBackup = argv[++i] ?? null;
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

function backupDirs(cwd) {
  return [
    process.env.BACKUP_DIR ? path.resolve(cwd, process.env.BACKUP_DIR) : null,
    path.join(cwd, "backups"),
    path.join(cwd, "data", "backups"),
  ].filter(Boolean);
}

function freshBackupExists(cwd) {
  const now = Date.now();
  return backupDirs(cwd).some((dir) => {
    if (!fs.existsSync(dir)) return false;
    return fs.readdirSync(dir).some((name) => {
      if (!/^invest-.*\.db$/.test(name)) return false;
      try { return now - fs.statSync(path.join(dir, name)).mtimeMs <= BACKUP_MAX_AGE_MS; } catch { return false; }
    });
  });
}

function latestBackupFile(cwd) {
  let best = null;
  let bestMtime = -1;
  for (const dir of backupDirs(cwd)) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (!/^invest-.*\.db$/.test(name)) continue;
      const file = path.join(dir, name);
      try {
        const mtime = fs.statSync(file).mtimeMs;
        if (mtime > bestMtime) { best = file; bestMtime = mtime; }
      } catch { /* skip unreadable */ }
    }
  }
  return best;
}

async function runProbe(ticker, probeUrl) {
  try {
    const resp = await fetch(`${probeUrl}?ticker=${encodeURIComponent(ticker)}`, { signal: AbortSignal.timeout(12_000) });
    if (!resp.ok) return { ok: false, reason: `probe HTTP ${resp.status}` };
    const body = await resp.json();
    if (!body || body.ok !== true) return { ok: false, reason: `probe: ${body?.error ?? "failed"}` };
    if (TICKERS[ticker].volume && body.hasUsableVolume !== true) {
      return { ok: false, reason: `probe source ${body.source} returned bars without usable volume` };
    }
    return { ok: true, source: body.source };
  } catch (error) {
    return { ok: false, reason: String(error).slice(0, 200) };
  }
}

async function applyCleanup(dbPath, ticker, args, cwd, probeUrl) {
  if (!ticker || !Object.prototype.hasOwnProperty.call(TICKERS, ticker)) {
    console.error(`[repair] --apply requires --ticker <${Object.keys(TICKERS).join("|")}>`);
    process.exit(1);
  }
  if (!args.skipBackupCheck && !freshBackupExists(cwd)) {
    console.error("[repair] fresh backup in backups/ (younger than 24h) not found — run pnpm db:backup first");
    process.exit(1);
  }
  if (!args.allowManualProvider && !args.skipPreflight) {
    const probe = await runProbe(ticker, probeUrl);
    if (!probe.ok) {
      console.error(`[repair] preflight blocked cleanup of ${ticker}: ${probe.reason}`);
      console.error("[repair] wait for a volume provider or use --allow-manual-provider (refill via ?provider=tv) / --skip-preflight");
      process.exit(1);
    }
    console.log(`[repair] preflight ok: ${ticker} source=${probe.source}`);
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
    console.log(`[repair] refill: curl -s "http://localhost:7777/api/chart?ticker=${ticker}&tf=D&refresh=true" | head -c 300`);
    const backup = latestBackupFile(cwd);
    if (backup) {
      const rel = path.relative(cwd, backup) || backup;
      console.log(`[repair] rollback: node scripts/repair-external-volumes.mjs --restore-ticker ${ticker}`
        + ` --from-backup ${rel} --apply --confirm-apply --db ${dbPath}`);
    }
  } finally {
    db.close();
  }
}

function restoreTicker(dbPath, ticker, backupPath, cwd) {
  if (!ticker || !Object.prototype.hasOwnProperty.call(TICKERS, ticker)) {
    console.error(`[repair] --restore-ticker requires <${Object.keys(TICKERS).join("|")}>`);
    process.exit(1);
  }
  const backupFile = path.resolve(cwd, backupPath ?? "");
  if (!backupPath || !fs.existsSync(backupFile)) {
    console.error(`[repair] backup file not found: ${backupPath}`);
    process.exit(1);
  }
  if (!fs.existsSync(dbPath)) {
    console.error(`[repair] database not found: ${dbPath}`);
    process.exit(1);
  }
  const src = new Database(backupFile, { readonly: true, fileMustExist: true });
  let dst = null;
  try {
    const candles = src.prepare(
      "SELECT source, trade_date, open, high, low, close, volume FROM chart_candles_daily WHERE ticker = ? ORDER BY trade_date",
    ).all(ticker);
    if (candles.length === 0) {
      console.error(`[repair] backup has 0 chart_candles_daily rows for ${ticker} — aborting restore`);
      process.exit(1);
    }
    const meta = src.prepare(
      "SELECT source, last_fetched_at, last_trade_date, status, history_complete FROM chart_feed_meta WHERE ticker = ?",
    ).get(ticker);
    dst = new Database(dbPath);
    const write = dst.transaction(() => {
      dst.prepare("DELETE FROM chart_candles_daily WHERE ticker = ?").run(ticker);
      dst.prepare("DELETE FROM chart_feed_meta WHERE ticker = ?").run(ticker);
      const insCandle = dst.prepare(
        "INSERT INTO chart_candles_daily (ticker, source, trade_date, open, high, low, close, volume) VALUES (?,?,?,?,?,?,?,?)",
      );
      for (const c of candles) insCandle.run(ticker, c.source, c.trade_date, c.open, c.high, c.low, c.close, c.volume);
      if (meta) {
        dst.prepare(
          "INSERT INTO chart_feed_meta (ticker, source, last_fetched_at, last_trade_date, status, history_complete) VALUES (?,?,?,?,?,?)",
        ).run(ticker, meta.source, meta.last_fetched_at, meta.last_trade_date, meta.status, meta.history_complete);
      }
    });
    write();
    console.log(`[repair] ${ticker}: restored chart_candles_daily=${candles.length} chart_feed_meta=${meta ? 1 : 0} from ${backupPath}`);
  } finally {
    src.close();
    dst?.close();
  }
}

const args = parseArgs(process.argv.slice(2));
if (args.restoreTicker) {
  if (!args.apply || !args.confirmApply) {
    console.error("[repair] --restore-ticker requires --apply --confirm-apply");
    process.exit(1);
  }
  restoreTicker(args.db, args.restoreTicker, args.fromBackup, process.cwd());
} else if (args.apply) {
  if (!args.confirmApply) {
    console.error("[repair] --apply requires --confirm-apply");
    process.exit(1);
  }
  const probeUrl = args.probeUrl || `http://127.0.0.1:${process.env.PORT || 7777}/api/chart/probe`;
  await applyCleanup(args.db, args.ticker, args, process.cwd(), probeUrl);
} else {
  const db = openDb(args.db);
  try { dryRun(db); } finally { db.close(); }
}
