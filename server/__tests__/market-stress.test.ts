import express from "express";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { applyChartSchema } from "../chart-schema";
import { writeDailyCandles, writeFeedMeta } from "../chart-store";
import { registerMarketRatiosRoute } from "../chart-synthetic";
import type { DailyCandle } from "../../src/shared/candles-aggregate";
import type { MarketStressSnapshot } from "../../src/shared/systemic-stress";

const LEGS = [
  "xauusd", "cb.f", "USDRUB.CBR", "IMOEX",
  "RU10Y", "RU02Y", "RU01Y", "KEYRATE", "RUSFAR",
  // Ноги Этапа M1 (SYN:CU_XAU / SYN:XAU_XAG / SYN:EQ_BOND_TR): без засева
  // loadMarketRatiosSnapshot уходит в сеть за пределами таймаута теста.
  "xagusd", "hg.f", "MCFTR", "RUGBITR3Y",
  // Ноги Этапа M2 (SYN:EXPORT_DOMESTIC): секторные индексы MOEX.
  "MOEXOG", "MOEXMM", "MOEXFN", "MOEXEU", "MOEXCN",
] as const;

const POINT_COUNT = 40;

function makeSeries(startIso: string, count: number, valueFn: (i: number) => number): DailyCandle[] {
  const base = Date.parse(`${startIso}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(base + i * 86_400_000).toISOString().slice(0, 10);
    const v = valueFn(i);
    return { date, open: v, high: v, low: v, close: v };
  });
}

function seedFresh(db: Database.Database, ticker: string, points: DailyCandle[]): void {
  writeDailyCandles(db, ticker, "test_seed", points);
  writeFeedMeta(db, ticker, "test_seed", points.at(-1)?.date ?? null, "ok", new Date().toISOString(), true);
}

function seedAllLegs(db: Database.Database): void {
  const legValue: Record<string, (i: number) => number> = {
    xauusd: () => 2600,
    "cb.f": () => 75,
    "USDRUB.CBR": (i) => 80 + i * 0.01,
    IMOEX: () => 2800,
    RU10Y: (i) => 14 + i * 0.005,
    RU02Y: (i) => 15 + i * 0.005,
    RU01Y: (i) => 15.5 + i * 0.005,
    KEYRATE: () => 16.5,
    RUSFAR: () => 16.6,
    xagusd: () => 31,
    "hg.f": () => 5.389,
    MCFTR: () => 7150,
    RUGBITR3Y: () => 625,
    MOEXOG: () => 8000,
    MOEXMM: () => 2000,
    MOEXFN: () => 4000,
    MOEXEU: () => 2000,
    MOEXCN: () => 8000,
  };
  for (const leg of LEGS) {
    const fn = legValue[leg];
    if (fn) seedFresh(db, leg, makeSeries("2026-11-01", POINT_COUNT, fn));
  }
}

describe("A8/A9 GET /api/market/stress", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;

  beforeEach(() => {
    db = new Database(":memory:");
    applyChartSchema(db);
    seedAllLegs(db);
    const app = express();
    app.use(express.json());
    registerMarketRatiosRoute(app, db);
    server = app.listen(0);
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(() => {
    server.close();
    db.close();
  });

  it("A8: 200, 5 осей с уровнями и overallLevel (Cache-Control: no-store)", async () => {
    const res = await fetch(`${baseUrl}/api/market/stress`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as MarketStressSnapshot;
    expect(body.axes).toHaveLength(5);
    for (const axis of body.axes) {
      expect(["calm", "elevated", "high", "critical", "na"]).toContain(axis.status);
      expect(axis.chartTicker.length).toBeGreaterThan(0);
      expect(axis.actualRu.length).toBeGreaterThan(0);
    }
    expect(["calm", "elevated", "high", "critical", "na"]).toContain(body.overallLevel);
    expect(body.disclaimer).toContain("Не является");
  });

  it("A9: TD-49 — после вызова 0 строк SYN:% в chart_candles_daily", async () => {
    const res = await fetch(`${baseUrl}/api/market/stress`);
    expect(res.status).toBe(200);
    const count = db
      .prepare("SELECT COUNT(*) AS n FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'")
      .get() as { n: number };
    expect(count.n).toBe(0);
  });
});
