import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { applyChartSchema } from "../chart-schema";

const SCRIPT = path.resolve(process.cwd(), "scripts/repair-external-volumes.mjs");
let dir = "";
let dbPath = "";

function run(args: string[], env: Record<string, string> = {}, cwd = process.cwd()): { ok: boolean; out: string } {
  try {
    const out = execFileSync(process.execPath, [SCRIPT, ...args], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env }, cwd,
    });
    return { ok: true, out };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return { ok: false, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "repair-volumes-"));
  dbPath = path.join(dir, "test.db");
  const db = new Database(dbPath);
  applyChartSchema(db);
  const ins = db.prepare("INSERT INTO chart_candles_daily (ticker, source, trade_date, open, high, low, close, volume) VALUES (?,?,?,?,?,?,?,?)");
  ins.run("xauusd", "tradingview", "2026-12-20", 1, 1, 1, 1, 700000); // воскресенье
  ins.run("xauusd", "twelvedata", "2026-12-21", 1, 2, 1, 2, null);
  ins.run("xagusd", "twelvedata", "2026-12-21", 1, 2, 1, 2, null);
  ins.run("dx.f", "yahoo", "2026-12-21", 1, 2, 1, 2, null);
  ins.run("btc.v", "tradingview", "2026-12-20", 1, 2, 1, 2, 1000); // воскресенье — норма для крипты
  db.prepare("INSERT INTO chart_feed_meta (ticker, source, last_fetched_at, last_trade_date, status, history_complete) VALUES ('xauusd','twelvedata','2026-12-21','2026-12-21','ok',0)").run();
  db.prepare("INSERT INTO chart_drawings (id, ticker, tool_type, points_json, created_at, updated_at) VALUES ('d1','xauusd','trend','[]','2026-12-21','2026-12-21')").run();
  db.close();
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe("repair-external-volumes.mjs", () => {
  it("S7a: --dry-run read-only находит MIXED_SOURCES/MISSING_VOLUME/SUNDAY_BARS и не меняет БД", () => {
    const before = fs.readFileSync(dbPath);
    const res = run(["--db", dbPath, "--dry-run"]);
    expect(res.ok).toBe(true);
    expect(res.out).toMatch(/xauusd: MIXED_SOURCES/);
    expect(res.out).toMatch(/xagusd: MISSING_VOLUME/);
    expect(res.out).toMatch(/sundayBars=1/);
    expect(res.out).toMatch(/dx\.f: OK \(index\)/);
    expect(fs.readFileSync(dbPath).equals(before)).toBe(true);
  });

  it("S7b: --apply без --confirm-apply — ошибка (код 1)", () => {
    const res = run(["--db", dbPath, "--apply", "--ticker", "xauusd", "--skip-backup-check"]);
    expect(res.ok).toBe(false);
    expect(res.out).toMatch(/--confirm-apply/);
  });

  it("S7c: --apply --confirm-apply удаляет только указанный тикер (candles+meta), drawings целы", () => {
    const res = run(["--db", dbPath, "--apply", "--confirm-apply", "--ticker", "xauusd", "--skip-backup-check", "--skip-preflight"]);
    expect(res.ok).toBe(true);
    expect(res.out).toMatch(/removed chart_candles_daily=2 chart_feed_meta=1/);
    expect(res.out).toMatch(/\/api\/chart\?ticker=xauusd&tf=D&refresh=true/);
    const db = new Database(dbPath, { readonly: true });
    expect((db.prepare("SELECT COUNT(*) n FROM chart_candles_daily WHERE ticker='xauusd'").get() as { n: number }).n).toBe(0);
    expect((db.prepare("SELECT COUNT(*) n FROM chart_feed_meta WHERE ticker='xauusd'").get() as { n: number }).n).toBe(0);
    expect((db.prepare("SELECT COUNT(*) n FROM chart_candles_daily WHERE ticker='xagusd'").get() as { n: number }).n).toBe(1);
    expect((db.prepare("SELECT COUNT(*) n FROM chart_drawings WHERE ticker='xauusd'").get() as { n: number }).n).toBe(1);
    db.close();
  });

  it("S7e: свежий invest-*.db в BACKUP_DIR разрешает --apply без --skip-backup-check", () => {
    const backups = path.join(dir, "backups-ok");
    fs.mkdirSync(backups, { recursive: true });
    fs.writeFileSync(path.join(backups, "invest-2026-12-24T18-00-00.db"), "backup");
    const res = run(["--db", dbPath, "--apply", "--confirm-apply", "--ticker", "xauusd", "--skip-preflight"], { BACKUP_DIR: backups }, dir);
    expect(res.ok).toBe(true);
    expect(res.out).toMatch(/removed chart_candles_daily=2/);
  });

  it("S7d: --apply без бэкапа (без --skip-backup-check) отклоняется", () => {
    const res = run(["--db", dbPath, "--apply", "--confirm-apply", "--ticker", "xauusd"],
      { BACKUP_DIR: path.join(dir, "empty-backups") }, dir);
    expect(res.ok).toBe(false);
    expect(res.out).toMatch(/fresh backup/i);
  });
});

describe("repair-external-volumes: preflight, allow-manual-provider, restore, btc.v", () => {
  it("R1: preflight block — недоступный probe отменяет удаление", () => {
    const res = run(["--db", dbPath, "--apply", "--confirm-apply", "--ticker", "xauusd", "--skip-backup-check",
      "--probe-url", "http://127.0.0.1:1/api/chart/probe"], {}, dir);
    expect(res.ok).toBe(false);
    expect(res.out).toMatch(/preflight blocked cleanup/);
    const db = new Database(dbPath, { readonly: true });
    expect((db.prepare("SELECT COUNT(*) n FROM chart_candles_daily WHERE ticker='xauusd'").get() as { n: number }).n).toBe(2);
    db.close();
  });

  it("R2: --allow-manual-provider пропускает preflight без сервера", () => {
    const res = run(["--db", dbPath, "--apply", "--confirm-apply", "--ticker", "xauusd", "--skip-backup-check", "--allow-manual-provider"]);
    expect(res.ok).toBe(true);
    expect(res.out).toMatch(/removed chart_candles_daily=2/);
  });

  it("R3: --restore-ticker восстанавливает candles+meta тикера из бэкапа, не трогая другие", () => {
    const bak = path.join(dir, "invest-bak.db");
    fs.copyFileSync(dbPath, bak);
    const clean = run(["--db", dbPath, "--apply", "--confirm-apply", "--ticker", "xauusd", "--skip-backup-check", "--skip-preflight"]);
    expect(clean.ok).toBe(true);
    expect(run(["--db", dbPath, "--restore-ticker", "xauusd"]).ok).toBe(false);
    const res = run(["--db", dbPath, "--restore-ticker", "xauusd", "--from-backup", bak, "--apply", "--confirm-apply"]);
    expect(res.ok).toBe(true);
    expect(res.out).toMatch(/restored chart_candles_daily=2 chart_feed_meta=1/);
    const db = new Database(dbPath, { readonly: true });
    expect((db.prepare("SELECT COUNT(*) n FROM chart_candles_daily WHERE ticker='xauusd'").get() as { n: number }).n).toBe(2);
    expect((db.prepare("SELECT COUNT(*) n FROM chart_feed_meta WHERE ticker='xauusd'").get() as { n: number }).n).toBe(1);
    expect((db.prepare("SELECT COUNT(*) n FROM chart_candles_daily WHERE ticker='xagusd'").get() as { n: number }).n).toBe(1);
    expect((db.prepare("SELECT COUNT(*) n FROM chart_drawings WHERE ticker='xauusd'").get() as { n: number }).n).toBe(1);
    db.close();
  });

  it("R3b: --restore-ticker из бэкапа с 0 строками тикера отклоняется", () => {
    const bak = path.join(dir, "invest-empty.db");
    const bdb = new Database(bak); applyChartSchema(bdb); bdb.close();
    const res = run(["--db", dbPath, "--restore-ticker", "xauusd", "--from-backup", bak, "--apply", "--confirm-apply"]);
    expect(res.ok).toBe(false);
    expect(res.out).toMatch(/0 chart_candles_daily rows/);
  });

  it("R4: btc.v с воскресным баром в --dry-run даёт OK", () => {
    const res = run(["--db", dbPath, "--dry-run"]);
    expect(res.ok).toBe(true);
    expect(res.out).toMatch(/btc\.v: OK/);
  });
});
