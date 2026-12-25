import express from "express";
import Database from "better-sqlite3";
import { beforeEach, afterEach, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { applyChartSchema } from "../chart-schema";
import { writeDailyCandles, writeFeedMeta } from "../chart-store";
import { registerMarketValuationRoute, type MarketValuationLoadOptions } from "../market-valuation";
import type { MarketValuationSnapshot } from "../../src/shared/equity-risk-premium";
import type { RawBondCandidate } from "../../src/shared/screener-types";

// 252 торговых дней окна + 120 точек ERP-истории → 5Y-статистика (n ≥ 60) заполнена.
const DAYS = 252 + 120;
const SOURCE = "test_seed";

function makeSeries(startIso: string, count: number, valueFn: (i: number) => number) {
  const base = Date.parse(`${startIso}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(base + i * 86_400_000).toISOString().slice(0, 10);
    const v = valueFn(i);
    return { date, open: v, high: v, low: v, close: v };
  });
}

function seedFresh(db: Database.Database, ticker: string, points: ReturnType<typeof makeSeries>): void {
  writeDailyCandles(db, ticker, SOURCE, points);
  writeFeedMeta(db, ticker, SOURCE, points.at(-1)?.date ?? null, "ok", new Date().toISOString(), true);
}

function seedLegs(db: Database.Database): void {
  seedFresh(db, "IMOEX", makeSeries("2025-01-01", DAYS, (i) => 3000 * Math.pow(1.1, i / 252)));
  seedFresh(db, "MCFTR", makeSeries("2025-01-01", DAYS, (i) => {
    const wiggle = 1 + (((i * 7) % 13) / 13 - 0.5) * 0.002;
    return 6000 * Math.pow(1.21, i / 252) * wiggle;
  }));
  seedFresh(db, "RU05Y", makeSeries("2025-01-01", DAYS, () => 15.0));
  seedFresh(db, "RUSFAR", makeSeries("2025-01-01", DAYS, () => 16.5));
  seedFresh(db, "RU03Y", makeSeries("2025-01-01", DAYS, () => 15.0));
}

function linkerRow(secid: string, matDate: string, yieldPercent: number): RawBondCandidate {
  return {
    secid, isin: secid, shortName: `ОФЗ-ИН ${secid}`, boardId: "TQOB",
    bondType: "ОФЗ-ИН (индексируемым номиналом)", faceUnit: "RUB", faceValue: 1000,
    pricePercent: 100, lotSize: 1, listLevel: 1, matDate, offerDate: null,
    yieldPercent, durationYears: null, dailyVolumeRub: 20_000_000, bid: null, ask: null,
  };
}

const LINKER_ROWS = [linkerRow("SU52005RMFS5", "2031-01-15", 6.5), linkerRow("SU52006RMFS6", "2032-01-15", 7.5)];

function seedCpi(db: Database.Database): void {
  db.prepare(
    "INSERT INTO observations (metric, as_of_date, value, source) VALUES ('cpi', '2025-12-01', 8.4, 'test')",
  ).run();
}

function makeApp(db: Database.Database, routeOptions: Partial<MarketValuationLoadOptions> = {}): void {
  const app = express();
  registerMarketValuationRoute(app, db, routeOptions);
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/market/valuation`;
}

let db: Database.Database;
let server: Server;
let baseUrl: string;

describe("GET /api/market/valuation (MV1–MV3)", () => {
  beforeEach(() => {
    db = new Database(":memory:");
    applyChartSchema(db);
    // Таблицы Книги прогнозов (schema из server/db.ts DDL, in-memory для теста).
    db.exec("CREATE TABLE IF NOT EXISTS observations (id INTEGER PRIMARY KEY AUTOINCREMENT, metric TEXT NOT NULL, as_of_date TEXT NOT NULL, value REAL NOT NULL, source TEXT NOT NULL, UNIQUE(metric, as_of_date, source))");
    db.exec("CREATE TABLE IF NOT EXISTS forecasts (id INTEGER PRIMARY KEY AUTOINCREMENT, metric TEXT NOT NULL, source TEXT NOT NULL, author TEXT, target_date TEXT NOT NULL, predicted_value REAL NOT NULL, direction TEXT, probability REAL, made_at TEXT NOT NULL, horizon_days INTEGER NOT NULL, notes TEXT)");
    seedLegs(db);
  });

  afterEach(() => {
    server?.close();
    db?.close();
  });

  it("MV1: 200 + no-store; erp и realYield валидны; 0 записей SYN:% (TD-49)", async () => {
    makeApp(db, { loadOfzRows: async () => LINKER_ROWS, asOfDate: "2026-01-15" });
    const res = await fetch(baseUrl);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as MarketValuationSnapshot;
    expect(body.erp).not.toBeNull();
    // Точные значения последней точки (i = 371): wiggle MCFTR = 1 + ((371·7 % 13)/13 − 0.5)·0.002
    // → divYield 10.1525 → round2 10.15; ERP к RU05Y 15 = −4.85, к RUSFAR 16.5 = −6.35.
    expect(body.erp!.divYield12mPct).toBeCloseTo(10.15, 2);
    expect(body.erp!.erpOfz5yPct).toBeCloseTo(-4.85, 2);
    expect(body.erp!.erpRusfarPct).toBeCloseTo(-6.35, 2);
    expect(body.erp!.percentile).not.toBeNull();
    expect(body.erp!.p10).not.toBeNull();
    expect(body.erp!.p50).not.toBeNull();
    expect(body.erp!.p90).not.toBeNull();
    expect(body.realYield).not.toBeNull();
    expect(body.realYield!.sampleCount).toBe(2);
    expect(body.realYield!.medianRealYieldPct).toBeCloseTo(7.0, 1);
    expect(body.realYield!.medianBreakevenPct).not.toBeNull();
    expect(body.realYield!.linkers.every((q) => q.secid.startsWith("SU5200"))).toBe(true);
    const syn = db.prepare("SELECT COUNT(*) AS n FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'").get() as { n: number };
    expect(syn.n).toBe(0);
  });

  it("MV2: падение доски ОФЗ-ИН оставляет erp рабочим, realYield = null", async () => {
    makeApp(db, { loadOfzRows: async () => { throw new Error("TQOB недоступна"); } });
    const res = await fetch(baseUrl);
    expect(res.status).toBe(200);
    const body = (await res.json()) as MarketValuationSnapshot;
    expect(body.erp).not.toBeNull();
    expect(body.erp!.erpOfz5yPct).not.toBeNull();
    expect(body.realYield).toBeNull();
    expect(body.errors.length).toBeGreaterThan(0);
    expect(body.errors[0]).toContain("realYield");
  });

  it("MV3: observations(metric='cpi') прокидывает actualCpiPct", async () => {
    seedCpi(db);
    makeApp(db, { loadOfzRows: async () => LINKER_ROWS, asOfDate: "2026-01-15" });
    const res = await fetch(baseUrl);
    expect(res.status).toBe(200);
    const body = (await res.json()) as MarketValuationSnapshot;
    expect(body.realYield!.actualCpiPct).toBeCloseTo(8.4, 2);
    expect(body.realYield!.actualCpiDate).toBe("2025-12-01");
    expect(body.realYield!.cpiSource).toBe("test");
  });
});
