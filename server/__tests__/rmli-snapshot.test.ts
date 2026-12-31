/**
 * @fileoverview Тесты Этапа R3A (RM-T21..RM-T23): недельный снапшот RMLI
 * (0 HTTP — fetch шпионится), идемпотентность 7 дней + запрет дубля target_date,
 * интеграция с scoreForecast (полярность Brier для below_cash), Express-роут
 * POST /api/rmli/snapshot (401/400/201/200) и graceful деградация без винтажей.
 */

import Database from "better-sqlite3";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { ensureCbrFxHistorySchema } from "../cbr-fx-history";
import { writeDailyCandles } from "../chart-store";
import { registerRmliRoutes } from "../rmli-routes";
import { applyRmliSchema } from "../rmli-schema";
import { captureRmliForecastSnapshot } from "../rmli-snapshot";
import { scoreForecast } from "../score";
import type { Forecast } from "../../src/shared/types";

const TOKEN = "test-data-token";
const AUTH = { Authorization: `Bearer ${TOKEN}` };
const N_DAYS = 1000;
const PERIOD = 57;
const MADE_AT_1 = "2026-06-01T10:00:00Z";
const MADE_AT_2 = "2026-06-04T10:00:00Z";
const MADE_AT_3 = "2026-06-09T10:00:00Z";

const BOOK_DDL = `
CREATE TABLE IF NOT EXISTS forecasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, metric TEXT NOT NULL, source TEXT NOT NULL, author TEXT,
  target_date TEXT NOT NULL, predicted_value REAL NOT NULL, direction TEXT, probability REAL,
  made_at TEXT NOT NULL, horizon_days INTEGER NOT NULL, notes TEXT
);
CREATE TABLE IF NOT EXISTS observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, metric TEXT NOT NULL, as_of_date TEXT NOT NULL,
  value REAL NOT NULL, source TEXT NOT NULL, UNIQUE(metric, as_of_date, source)
);`;

const sinVal = (i: number): number => 50 + 10 * Math.sin((2 * Math.PI * i) / PERIOD);
const CANDLE_TICKERS: Record<string, (i: number) => number> = {
  MCFTR: (i) => 7000 * Math.exp(0.3 * sinPhase(i)), IMOEX: () => 2600,
  RU10Y: sinVal, RU02Y: sinVal, RU01Y: sinVal, RU05Y: sinVal, KEYRATE: () => 16.5,
  "CNYRUB.CETS": () => 11.5, RUSFAR: () => 16.6, RUGBITR3Y: () => 620, RGBITR: () => 640,
  MOEXOG: () => 8000, MOEXMM: () => 2000, MOEXFN: () => 4000, MOEXEU: () => 2000, MOEXCN: () => 8000,
};
const MARKET_HISTORY_SERIES: Record<string, (i: number) => number> = {
  RUSFARIND: () => 1000, RUGBITR3Y: () => 620, RUCBTRAA3YNS: () => 650, "cbr:gold": () => 8000,
};

function sinPhase(i: number): number {
  return Math.sin((2 * Math.PI * i) / PERIOD);
}

function dateAt(i: number): string {
  return new Date(Date.parse("2024-01-01T00:00:00Z") + i * 86_400_000).toISOString().slice(0, 10);
}

function seedHistory(db: Database.Database, count: number): void {
  db.exec(`CREATE TABLE IF NOT EXISTS market_history_daily (
    series_id TEXT NOT NULL, trade_date TEXT NOT NULL, close REAL NOT NULL,
    source TEXT NOT NULL, fetched_at TEXT NOT NULL, PRIMARY KEY (series_id, trade_date))`);
  const insert = db.prepare(
    "INSERT OR REPLACE INTO market_history_daily (series_id, trade_date, close, source, fetched_at) VALUES (?, ?, ?, 'test_seed', 'x')",
  );
  for (const [seriesId, fn] of Object.entries(MARKET_HISTORY_SERIES)) {
    for (let i = 0; i < count; i += 1) insert.run(seriesId, dateAt(i), fn(i));
  }
}

function seedCandles(db: Database.Database, from: number, to: number): void {
  for (const [ticker, fn] of Object.entries(CANDLE_TICKERS)) {
    const points = Array.from({ length: to - from }, (_, k) => {
      const i = from + k;
      const v = fn(i);
      return { date: dateAt(i), open: v, high: v, low: v, close: v };
    });
    writeDailyCandles(db, ticker, "test_seed", points);
  }
}

function seedAll(db: Database.Database, count = N_DAYS): void {
  applyChartSchema(db);
  ensureCbrFxHistorySchema(db);
  applyRmliSchema(db);
  db.exec(BOOK_DDL);
  seedHistory(db, count);
  seedCandles(db, 0, count);
}

function rows(db: Database.Database, sql: string): Array<Record<string, unknown>> {
  return db.prepare(sql).all() as Array<Record<string, unknown>>;
}

describe("RM-T21: captureRmliForecastSnapshot — 0 HTTP, идемпотентность, скоринг", () => {
  let db: Database.Database;

  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network calls are forbidden in rmli snapshot"));
    db = new Database(":memory:");
    seedAll(db);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    db.close();
  });

  it("создаёт observations rmli_local и forecasts rmli_v1, fetch не вызывается", { timeout: 60_000 }, () => {
    const result = captureRmliForecastSnapshot(db, 63, MADE_AT_1);
    expect(result.createdCount).toBeGreaterThan(0);
    expect(result.observationsUpserted).toBeGreaterThan(0);
    const obs = rows(db, "SELECT DISTINCT metric FROM observations WHERE source = 'rmli_local'");
    expect(obs.length).toBe(6);
    const fc = rows(db, "SELECT * FROM forecasts WHERE source = 'rmli_v1'");
    expect(fc.length).toBe(result.createdCount);
    for (const f of fc) {
      expect(f.author).toBe("rmli:h63");
      expect(f.horizon_days).toBe(63);
      if (f.direction === null) expect(f.probability).toBeNull();
      else expect(Number(f.probability)).toBeGreaterThan(0.5);
    }
    expect(vi.mocked(globalThis.fetch)).not.toHaveBeenCalled();
  });

  it("повтор в ту же неделю → createdCount = 0, дублей нет; через 8 дней с новыми данными → новая порция", { timeout: 60_000 }, () => {
    captureRmliForecastSnapshot(db, 63, MADE_AT_1);
    const firstCount = rows(db, "SELECT id FROM forecasts WHERE source = 'rmli_v1'").length;
    const again = captureRmliForecastSnapshot(db, 63, MADE_AT_2);
    expect(again.createdCount).toBe(0);
    expect(rows(db, "SELECT id FROM forecasts WHERE source = 'rmli_v1'").length).toBe(firstCount);
    seedCandles(db, N_DAYS, N_DAYS + 10); // ось удлинилась → новый asOf и новый target_date
    const later = captureRmliForecastSnapshot(db, 63, MADE_AT_3);
    expect(later.createdCount).toBeGreaterThan(0);
  });

  it("scoreForecast: ниже эталона → directionHit для below_cash, Brier полярен; abstain → brier null", { timeout: 60_000 }, () => {
    const asOf = captureRmliForecastSnapshot(db, 63, MADE_AT_1).asOf;
    const down = db.prepare(
      "SELECT * FROM forecasts WHERE source = 'rmli_v1' AND direction = 'down' LIMIT 1",
    ).get() as Forecast | undefined;
    expect(down).toBeDefined();
    const baselineObs = db.prepare(
      "SELECT value FROM observations WHERE source = 'rmli_local' AND metric = ? AND as_of_date = ?",
    ).get(down!.metric, asOf) as { value: number } | undefined;
    expect(baselineObs).toBeDefined();
    const actual = baselineObs!.value * 0.9; // R_m(target) реально ниже уровня made_at
    const score = scoreForecast(down!, actual, baselineObs!.value);
    expect(score.directionHit).toBe(true);
    expect(score.brier).toBeCloseTo((down!.probability! - 1) ** 2, 12);
    expect(score.brier!).toBeLessThan(0.25);
    const abstain = db.prepare(
      "SELECT * FROM forecasts WHERE source = 'rmli_v1' AND direction IS NULL LIMIT 1",
    ).get() as Forecast | undefined;
    expect(abstain).toBeDefined();
    const abstainScore = scoreForecast(abstain!, abstain!.predicted_value, baselineObs!.value);
    expect(abstainScore.directionHit).toBeNull();
    expect(abstainScore.brier).toBeNull();
    expect(abstainScore.absError).toBe(0);
  });
});

describe("RM-T22: POST /api/rmli/snapshot — 401/400/201/200", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;

  beforeEach(() => {
    process.env.DATA_TOKEN = TOKEN;
    db = new Database(":memory:");
    seedAll(db);
    const app = express();
    app.use(express.json());
    registerRmliRoutes(app, db);
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    delete process.env.DATA_TOKEN;
    server.close();
    db.close();
  });

  it("без токена → 401; horizon 99 → 400; horizon 63 → 201, повтор → 200", { timeout: 60_000 }, async () => {
    const denied = await fetch(`${baseUrl}/api/rmli/snapshot`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}),
    });
    expect(denied.status).toBe(401);
    const bad = await fetch(`${baseUrl}/api/rmli/snapshot`, {
      method: "POST", headers: { "Content-Type": "application/json", ...AUTH }, body: JSON.stringify({ horizon: 99 }),
    });
    expect(bad.status).toBe(400);
    const ok = await fetch(`${baseUrl}/api/rmli/snapshot`, {
      method: "POST", headers: { "Content-Type": "application/json", ...AUTH }, body: JSON.stringify({ horizon: 63 }),
    });
    expect(ok.status).toBe(201);
    const body = await ok.json() as { createdCount: number; horizonDays: number };
    expect(body.createdCount).toBeGreaterThan(0);
    expect(body.horizonDays).toBe(63);
    const repeat = await fetch(`${baseUrl}/api/rmli/snapshot`, {
      method: "POST", headers: { "Content-Type": "application/json", ...AUTH }, body: JSON.stringify({}),
    });
    expect(repeat.status).toBe(200);
    expect(((await repeat.json()) as { createdCount: number }).createdCount).toBe(0);
  });
});

describe("RM-T23: пустая macro_vintage_obs — graceful деградация", () => {
  it("не падает, observations без NaN, abstain-прогнозы с direction/probability = null", { timeout: 60_000 }, () => {
    const db = new Database(":memory:");
    seedAll(db, 400);
    const result = captureRmliForecastSnapshot(db, 63, MADE_AT_1);
    expect(result.createdCount).toBeGreaterThanOrEqual(0);
    const obs = rows(db, "SELECT value FROM observations WHERE source = 'rmli_local'");
    for (const o of obs) expect(Number.isFinite(Number(o.value))).toBe(true);
    const fc = rows(db, "SELECT * FROM forecasts WHERE source = 'rmli_v1'");
    for (const f of fc) {
      expect(Number.isFinite(Number(f.predicted_value))).toBe(true);
      if (f.direction === null) {
        expect(f.probability).toBeNull();
      } else {
        expect(Number(f.probability)).toBeGreaterThan(0.5);
      }
    }
    const empty = captureRmliForecastSnapshot(db, 63, MADE_AT_2);
    expect(empty.createdCount).toBe(0);
    db.close();
  });
});
