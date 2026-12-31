import Database from "better-sqlite3";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { ensureCbrFxHistorySchema } from "../cbr-fx-history";
import { writeDailyCandles } from "../chart-store";
import { registerRmliRoutes } from "../rmli-routes";
import { applyRmliSchema, readVintageSeries } from "../rmli-schema";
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
  RU05Y: () => 13,
  KEYRATE: () => 16.5,
  "CNYRUB.CETS": () => 11.5,
  RUSFAR: () => 16.6,
  "cbr:gold": () => 8000,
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

function vintageOf(
  seriesId: string,
  obsDate: string,
  availableAt: string,
  revisionSeq: number,
  value: number,
): VintageObservation {
  return { seriesId, obsDate, pubDate: availableAt.slice(0, 10), availableAt, revisionSeq, value, source: "test_seed" };
}

describe("RM-T8..T10: /api/rmli/*", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;

  beforeEach(() => {
    process.env.DATA_TOKEN = TOKEN;
    db = new Database(":memory:");
    applyChartSchema(db);
    // R2: urals_rub = urals_usd × USDRUB ЦБ (вариант б) — fixture'у нужна таблица курсов ЦБ.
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

  it("RM-T8: GET dataset-status 200, no-store, obsCount > 0, TD-49 = 0", async () => {
    const res = await fetch(`${baseUrl}/api/rmli/dataset-status`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as {
      factors: Array<{ id: string; obsCount: number }>;
      markets: Array<{ id: string; obsCount: number }>;
    };
    const ofz = body.factors.find((f) => f.id === "ofz_10y");
    expect(ofz?.obsCount).toBeGreaterThan(0);
    const imoex = body.markets.find((m) => m.id === "imoex_tr");
    expect(imoex).toBeDefined();
    const synCount = db
      .prepare("SELECT COUNT(*) AS n FROM chart_candles_daily WHERE ticker LIKE 'RMLI%' OR ticker LIKE 'SYN:%'")
      .get() as { n: number };
    expect(synCount.n).toBe(0);
  });

  it("RM-T9(а): POST без токена → 401", async () => {
    const res = await fetch(`${baseUrl}/api/rmli/vintage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: [] }),
    });
    expect(res.status).toBe(401);
  });

  it("RM-T9(б): available_at < obs_date → 400 и 0 строк", async () => {
    const bad = [vintageOf("m2x_yoy", "2026-11-30", "2026-11-15T10:00:00+03:00", 0, 9.1)];
    const res = await fetch(`${baseUrl}/api/rmli/vintage`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ items: bad }),
    });
    expect(res.status).toBe(400);
    const count = db.prepare("SELECT COUNT(*) AS n FROM macro_vintage_obs").get() as { n: number };
    expect(count.n).toBe(0);
  });

  it("RM-T9(в) + RM-T10: валидный батч → 201, ревизии без дублей, идемпотентность", async () => {
    const batch = [
      vintageOf("m2x_yoy", "2026-10-31", "2026-11-29T10:00:00+03:00", 0, 11.9),
      vintageOf("m2x_yoy", "2026-10-31", "2026-12-28T10:00:00+03:00", 1, 11.7),
    ];
    const first = await fetch(`${baseUrl}/api/rmli/vintage`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ items: batch }),
    });
    expect(first.status).toBe(201);
    const again = await fetch(`${baseUrl}/api/rmli/vintage`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ items: [batch[1]] }),
    });
    expect(again.status).toBe(201);
    const rows = readVintageSeries(db, "m2x_yoy");
    expect(rows).toHaveLength(2);
    const count = db.prepare("SELECT COUNT(*) AS n FROM macro_vintage_obs").get() as { n: number };
    expect(count.n).toBe(2);
    const rev1 = rows.find((r) => r.revisionSeq === 1);
    expect(rev1?.value).toBeCloseTo(11.7, 6);
  });
});
