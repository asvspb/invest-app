/**
 * @fileoverview Golden-тесты Этапа R2B (RM-T16b..RM-T18): P2-фиксы витрины
 * (gold shift по календарю, corp_gspread_pp поверх прокси TD-73, urals_rub =
 * urals_usd × USDRUB), GET /api/rmli/forecast, MAX_VINTAGE_BATCH = 400,
 * vintage-aware кэш прогноза и деградация без seed винтажей.
 */

import Database from "better-sqlite3";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { ensureCbrFxHistorySchema } from "../cbr-fx-history";
import { writeDailyCandles } from "../chart-store";
import { registerRmliRoutes } from "../rmli-routes";
import { applyRmliSchema } from "../rmli-schema";
import { buildGoldRubShifted, buildMasterAxis, buildRawFactorMap } from "../rmli-dataset";
import type { DailyCandle } from "../../src/shared/candles-aggregate";
import type { VintageObservation } from "../../src/shared/rmli-types";

const TOKEN = "test-data-token";
const AUTH = { Authorization: `Bearer ${TOKEN}` };

function makeSeries(startIso: string, count: number, valueFn: (i: number) => number): DailyCandle[] {
  const base = Date.parse(`${startIso}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(base + i * 86_400_000).toISOString().slice(0, 10);
    const v = valueFn(i);
    return { date, open: v, high: v, low: v, close: v };
  });
}

const CANDLE_TICKERS: Record<string, (i: number) => number> = {
  MCFTR: () => 7000,
  IMOEX: () => 2600,
  RU10Y: () => 13.5,
  RU02Y: () => 12.5,
  RU01Y: () => 14.5,
  KEYRATE: () => 16.5,
  "CNYRUB.CETS": () => 11.5,
  RUSFAR: () => 16.6,
  RUGBITR3Y: () => 620,
  RGBITR: () => 640,
  MOEXOG: () => 8000,
  MOEXMM: () => 2000,
  MOEXFN: () => 4000,
  MOEXEU: () => 2000,
  MOEXCN: () => 8000,
};

const MARKET_HISTORY_SERIES: Record<string, (i: number) => number> = {
  RUSFARIND: (i) => 1000 + i,
  RUGBITR3Y: () => 620,
  RUCBTRAA3YNS: () => 650,
};

function seedAll(db: Database.Database): void {
  const dates = makeSeries("2026-06-01", 30, (i) => i).map((c) => c.date);
  db.exec(`CREATE TABLE IF NOT EXISTS market_history_daily (
    series_id TEXT NOT NULL, trade_date TEXT NOT NULL, close REAL NOT NULL,
    source TEXT NOT NULL, fetched_at TEXT NOT NULL, PRIMARY KEY (series_id, trade_date))`);
  const insert = db.prepare(
    "INSERT OR REPLACE INTO market_history_daily (series_id, trade_date, close, source, fetched_at) VALUES (?, ?, ?, 'test_seed', '2026-06-30')",
  );
  for (const [seriesId, fn] of Object.entries(MARKET_HISTORY_SERIES)) {
    for (let i = 0; i < dates.length; i += 1) insert.run(seriesId, dates[i], fn(i));
  }
  for (const [ticker, fn] of Object.entries(CANDLE_TICKERS)) {
    writeDailyCandles(db, ticker, "test_seed", makeSeries("2026-06-01", 30, fn));
  }
}

function insertMarketHistory(db: Database.Database, seriesId: string, points: DailyCandle[]): void {
  const insert = db.prepare(
    "INSERT OR REPLACE INTO market_history_daily (series_id, trade_date, close, source, fetched_at) VALUES (?, ?, ?, 'test_seed', '2026-06-30')",
  );
  for (const p of points) insert.run(seriesId, p.date, p.close);
}

function vintageOf(seriesId: string, obsDate: string, availableAt: string, value: number): VintageObservation {
  return { seriesId, obsDate, pubDate: availableAt.slice(0, 10), availableAt, revisionSeq: 0, value, source: "test_seed" };
}

function insertVintages(db: Database.Database, rows: readonly VintageObservation[]): void {
  const insert = db.prepare(
    "INSERT OR REPLACE INTO macro_vintage_obs (series_id, obs_date, pub_date, available_at, revision_seq, value, source) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  for (const r of rows) insert.run(r.seriesId, r.obsDate, r.pubDate, r.availableAt, r.revisionSeq, r.value, r.source);
}

describe("RM-T16b..T16г: P2-фиксы витрины", () => {
  let db: Database.Database;
  beforeEach(() => {
    db = new Database(":memory:");
    applyChartSchema(db);
    ensureCbrFxHistorySchema(db);
    applyRmliSchema(db);
    seedAll(db);
  });
  afterEach(() => db.close());

  it("RM-T16б: buildGoldRubShifted подхватывает субботний фиксинг ЦБ в понедельник", () => {
    // Пятница 2026-06-05 = 5555, суббота 2026-06-06 (фиксинг ЦБ) = 7777.
    insertMarketHistory(db, "cbr:gold", [
      { date: "2026-06-05", open: 5555, high: 5555, low: 5555, close: 5555 },
      { date: "2026-06-06", open: 7777, high: 7777, low: 7777, close: 7777 },
    ]);
    const axis = buildMasterAxis(db).filter((d) => d >= "2026-06-08");
    const shifted = buildGoldRubShifted(db, axis);
    expect(axis[0]).toBe("2026-06-08");
    expect(shifted[0]).toBe(7777);
  });

  it("RM-T16в: corp_gspread_pp в macro_vintage_obs перекрывает прокси TD-73", () => {
    insertVintages(db, [vintageOf("corp_gspread_pp", "2026-06-04", "2026-06-05T10:00:00+03:00", 1.23)]);
    const axis = buildMasterAxis(db).filter((d) => d >= "2026-06-08");
    const raw = buildRawFactorMap(db, buildMasterAxis(db));
    const idx = buildMasterAxis(db).indexOf("2026-06-08");
    expect(raw.corp_gspread[idx]).toBeCloseTo(1.23, 9);
    expect(axis.length).toBeGreaterThan(0);
  });

  it("RM-T16г: urals_rub = urals_usd × USDRUB (вариант б)", () => {
    insertVintages(db, [vintageOf("urals_usd", "2026-06-04", "2026-06-05T12:00:00+03:00", 60)]);
    writeDailyCandles(db, "USDRUB.CBR", "test_seed", makeSeries("2026-06-05", 2, () => 90));
    const full = buildMasterAxis(db);
    const raw = buildRawFactorMap(db, full);
    const idx = full.indexOf("2026-06-08");
    expect(raw.urals_rub[idx]).toBeCloseTo(60 * 90, 6);
    // До публикации винтажа значения нет.
    const before = full.indexOf("2026-06-05");
    expect(raw.urals_rub[before]).toBeNull();
  });
});

describe("RM-T17/T18: GET /api/rmli/forecast, батч 400, кэш, деградация", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;

  beforeEach(() => {
    process.env.DATA_TOKEN = TOKEN;
    db = new Database(":memory:");
    applyChartSchema(db);
    ensureCbrFxHistorySchema(db);
    applyRmliSchema(db);
    seedAll(db);
    const app = express();
    app.use(express.json());
    registerRmliRoutes(app, db);
    server = app.listen(0);
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(() => {
    delete process.env.DATA_TOKEN;
    server.close();
    db.close();
  });

  interface ForecastBody {
    asOf: string;
    vintageSeeded?: boolean;
    datasetSummary?: { vintageSeeded: boolean };
    horizons: Record<string, Array<{ market: string; status: string; abstainReasons: string[] }>>;
    macroState: { rmliScore: number | null };
  }

  it("RM-T17: 200/no-store, 3 горизонта × 7 рынков, 0 записей RMLI*/SYN:*, батч 401 → 400", async () => {
    const res = await fetch(`${baseUrl}/api/rmli/forecast`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json() as ForecastBody;
    expect(Object.keys(body.horizons).sort()).toEqual(["126", "21", "63"]);
    for (const key of Object.keys(body.horizons)) {
      const rows = body.horizons[key];
      if (rows === undefined) throw new Error(`horizons[${key}] отсутствует в ответе`);
      expect(rows).toHaveLength(7);
      for (const f of rows) {
        expect(["above_cash", "below_cash", "abstain"]).toContain(f.status);
      }
    }
    const synCount = db.prepare(
      "SELECT COUNT(*) AS n FROM chart_candles_daily WHERE ticker LIKE 'RMLI%' OR ticker LIKE 'SYN:%'",
    ).get() as { n: number };
    expect(synCount.n).toBe(0);
    const tooBig = Array.from({ length: 401 }, () => ({ seriesId: "m2x_yoy" }));
    const res401 = await fetch(`${baseUrl}/api/rmli/vintage`, {
      method: "POST", headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ items: tooBig }),
    });
    expect(res401.status).toBe(400);
  });

  it("RM-T17: кэш прогноза инвалидируется после POST /api/rmli/vintage (seeded false → true)", async () => {
    const before = await (await fetch(`${baseUrl}/api/rmli/forecast`)).json() as ForecastBody;
    expect(before.datasetSummary?.vintageSeeded).toBe(false);
    const row = vintageOf("m2x_yoy", "2026-05-01", "2026-06-05T10:00:00+03:00", 9.5);
    const res = await fetch(`${baseUrl}/api/rmli/vintage`, {
      method: "POST", headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ items: [row] }),
    });
    expect(res.status).toBe(201);
    const after = await (await fetch(`${baseUrl}/api/rmli/forecast`)).json() as ForecastBody;
    expect(after.datasetSummary?.vintageSeeded).toBe(true);
  });

  it("RM-T18: пустая macro_vintage_obs → 200, seeded=false, без NaN/Infinity, рынки abstain", async () => {
    const res = await fetch(`${baseUrl}/api/rmli/forecast`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text.includes("NaN") || text.includes("Infinity")).toBe(false);
    const body = JSON.parse(text) as ForecastBody & { markets?: unknown };
    expect(body.datasetSummary?.vintageSeeded).toBe(false);
    let abstain = 0;
    let total = 0;
    for (const key of Object.keys(body.horizons)) {
      const rows = body.horizons[key];
      if (rows === undefined) throw new Error(`horizons[${key}] отсутствует в ответе`);
      for (const f of rows) {
        total += 1;
        if (f.status === "abstain") abstain += 1;
      }
    }
    expect(total).toBe(21);
    expect(abstain).toBeGreaterThan(0);
  });
});
