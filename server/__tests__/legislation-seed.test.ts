/**
 * @fileoverview Smoke-тест сид-скрипта LW-001 (P2-3 ревью): идемпотентность L9
 * проверяется запуском `node scripts/seed-legislation-lw001.mjs` на временной БД.
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

// Vitest запускается с cwd = корень репозитория.
const SCRIPT = path.resolve(process.cwd(), "scripts/seed-legislation-lw001.mjs");

interface Counts {
  rows: number;
  history: number;
}

function countsOf(dbPath: string): Counts {
  const db = new Database(dbPath, { readonly: true });
  try {
    const rows = db.prepare("SELECT COUNT(*) AS n FROM legislative_watch WHERE code = 'LW-001'")
      .get() as { n: number };
    const history = db.prepare(
      "SELECT COUNT(*) AS n FROM legislative_stage_history",
    ).get() as { n: number };
    return { rows: rows.n, history: history.n };
  } finally {
    db.close();
  }
}

describe("scripts/seed-legislation-lw001.mjs (L9)", () => {
  it("двойной запуск → 1 запись LW-001, ровно 2 строки истории, 0 дублей", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "leg-seed-"));
    const dbPath = path.join(dir, "seed-test.db");
    // Скрипт работает на существующем файле БД — создаём пустую копию.
    execFileSync("node", ["-e",
      `require('better-sqlite3')(${JSON.stringify(dbPath)}).exec('CREATE TABLE x(a)')`]);
    try {
      const output = execFileSync("node", [SCRIPT, "--db", dbPath], { encoding: "utf8" });
      expect(output).toContain("ok");
      // Второй запуск — без дублей.
      execFileSync("node", [SCRIPT, "--db", dbPath], { encoding: "utf8" });
      expect(countsOf(dbPath)).toEqual({ rows: 1, history: 2 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("отказ без --confirm-apply на пути, не похожем на тестовый", () => {
    // вне /tmp — иначе «tmp-путь» по дизайну скрипта считается безопасным.
    const dir = mkdtempSync(path.join(os.homedir(), "leg-seed-refuse-"));
    const dbPath = path.join(dir, "prod-like.db");
    try {
      execFileSync("node", ["-e",
        `require('better-sqlite3')(${JSON.stringify(dbPath)}).exec('CREATE TABLE x(a)')`]);
      let failed = false;
      try {
        execFileSync("node", [SCRIPT, "--db", dbPath], { encoding: "utf8", stdio: "pipe" });
      } catch {
        failed = true;
      }
      expect(failed).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
