/**
 * @fileoverview GLI Этап G2B: golden-кейсы GL-T18..GL-T20 (docs/ai/spec-gli-stage2.md
 * §5) на :memory: SQLite — 0 живой сети, TD-49 = 0, кэш и graceful деградация.
 */

import Database from "better-sqlite3";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { applyRmliSchema, readVintageSeries, upsertVintageBatch } from "../rmli-schema";
import { writeDailyCandles } from "../chart-store";
import { registerGliRoutes } from "../gli-routes";
import { registerRmliRoutes } from "../rmli-routes";
import { buildGliForecastPayload, clearGliForecastCache } from "../gli-forecast";
import { addDaysIso } from "../gli-fred-cftc";

const TOKEN = "test-data-token";
const AUTH = { Authorization: `Bearer ${TOKEN}` };
const FRED_GLI_CSV = "observation_date,DGS10\n2026-03-02,4.2\n";
const N_BARS = 420;

function seedDb(db: Database.Database): void {
  const dates = Array.from({ length: N_BARS }, (_, i) => addDaysIso("2025-09-01", i));
  writeDailyCandles(db, "xauusd", "test_seed", dates.map((d, i) => ({
    date: d, open: 2600 + i * 0.1, high: 2601 + i * 0.1, low: 2599 + i * 0.1, close: 2600.5 + i * 0.1,
  })));
  const rows = dates.flatMap((d, i) => [
    { seriesId: "fred_dgs10", obsDate: d, pubDate: d, availableAt: d, revisionSeq: 0, value: 4.2 + 0.001 * i, source: "test_seed" },
    { seriesId: "fred_dgs2", obsDate: d, pubDate: d, availableAt: d, revisionSeq: 0, value: 4.0 + 0.001 * i, source: "test_seed" },
  ]);
  upsertVintageBatch(db, rows);
}

function makeApp(db: Database.Database): express.Express {
  const app = express();
  app.use(express.json());
  registerGliRoutes(app, db, { gapMs: 0, fetcher: async () => new Response(FRED_GLI_CSV, { status: 200 }) });
  registerRmliRoutes(app, db);
  return app;
}

describe("GL-T18: GET /api/gli/forecast — структура, no-store, TD-49", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;

  beforeEach(() => {
    process.env.DATA_TOKEN = TOKEN;
    db = new Database(":memory:");
    applyChartSchema(db);
    applyRmliSchema(db);
    seedDb(db);
    const app = makeApp(db);
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => server.close());

  it("200, no-store, 3 контура × 4 горизонта, 0 NaN/Infinity, TD-49 = 0", async () => {
    const candleCount = (db.prepare("SELECT COUNT(*) AS n FROM chart_candles_daily").get() as { n: number }).n;
    const res = await fetch(`${baseUrl}/api/gli/forecast`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json() as import("../../src/shared/gli-model-types").GliForecastPayload;
    expect(Object.keys(body.contours).sort()).toEqual(["intermarket_mid", "macro_long", "market_short"]);
    expect(Object.keys(body.horizons).map(Number).sort((a, b) => a - b)).toEqual([1, 5, 20, 63]);
    expect(body.datasetSummary.goldBarsCount).toBe(N_BARS);
    expect(body.datasetSummary.vintagesSynced).toBe(true);
    const walk = (x: unknown, path: string): void => {
      if (typeof x === "number") {
        expect(Number.isNaN(x), path).toBe(false);
        expect(Number.isFinite(x), path).toBe(true);
      } else if (x !== null && typeof x === "object") {
        for (const [k, v] of Object.entries(x)) walk(v, `${path}.${k}`);
      }
    };
    walk(body, "payload");
    const candleCountAfter = (db.prepare("SELECT COUNT(*) AS n FROM chart_candles_daily").get() as { n: number }).n;
    expect(candleCountAfter).toBe(candleCount);
    // Пустые контуры (нет допущенных факторов) — строго no_admitted_exogenous.
    expect(body.contours.market_short.status).toBe("neutral_abstain");
    expect(body.contours.market_short.abstainReasons).toContain("no_admitted_exogenous");
    expect(body.contours.intermarket_mid.status).toBe("neutral_abstain");
    expect(body.contours.intermarket_mid.abstainReasons).toContain("no_admitted_exogenous");
  });
});

describe("GL-T19: инвалидация WeakMap-кэша", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;

  beforeEach(() => {
    process.env.DATA_TOKEN = TOKEN;
    db = new Database(":memory:");
    applyChartSchema(db);
    applyRmliSchema(db);
    seedDb(db);
    const app = makeApp(db);
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => server.close());

  it("повторный GET — кэш (тот же generatedAt); rmli/vintage и ?refresh=1 обновляют", async () => {
    const first = await (await fetch(`${baseUrl}/api/gli/forecast`)).json() as { generatedAt: string };
    const second = await (await fetch(`${baseUrl}/api/gli/forecast`)).json() as { generatedAt: string };
    expect(second.generatedAt).toBe(first.generatedAt);
    const freshVintage = {
      seriesId: "fred_dgs10", obsDate: addDaysIso("2025-09-01", N_BARS - 1), pubDate: addDaysIso("2025-09-01", N_BARS - 1),
      availableAt: addDaysIso("2025-09-01", N_BARS - 1), revisionSeq: 1, value: 4.5, source: "manual_test",
    };
    const upsertRes = await fetch(`${baseUrl}/api/rmli/vintage`, {
      method: "POST", headers: { "content-type": "application/json", ...AUTH },
      body: JSON.stringify({ items: [freshVintage] }),
    });
    expect(upsertRes.status).toBe(201);
    const afterVintage = await (await fetch(`${baseUrl}/api/gli/forecast`)).json() as { generatedAt: string; datasetSummary: { vintagesSynced: boolean } };
    expect(afterVintage.generatedAt).not.toBe(first.generatedAt);
    const refreshed = await (await fetch(`${baseUrl}/api/gli/forecast?refresh=1`)).json() as { generatedAt: string };
    expect(refreshed.generatedAt).not.toBe(afterVintage.generatedAt);
    expect((db.prepare("SELECT COUNT(*) AS n FROM chart_candles_daily").get() as { n: number }).n).toBe(N_BARS);
    expect(readVintageSeries(db, "fred_dgs10").some((r) => r.revisionSeq === 1)).toBe(true);
    // Инвалидация через POST /api/gli/sync-vintages (инкрементальный синк пишет новые obs).
    const syncRes = await fetch(`${baseUrl}/api/gli/sync-vintages`, {
      method: "POST", headers: { "content-type": "application/json", ...AUTH }, body: "{}",
    });
    expect(syncRes.status).toBe(200);
    const syncBody = await syncRes.json() as { synced: Record<string, number> };
    expect(Object.keys(syncBody.synced).length).toBeGreaterThan(0);
    const afterSync = await (await fetch(`${baseUrl}/api/gli/forecast`)).json() as { generatedAt: string };
    expect(afterSync.generatedAt).not.toBe(refreshed.generatedAt);
  });
});

describe("GL-T20: graceful деградация на пустой БД", () => {
  it("пустые xauusd и macro_vintage_obs → 200, gliScore null, 0 исключений", async () => {
    process.env.DATA_TOKEN = TOKEN;
    const db = new Database(":memory:");
    applyChartSchema(db);
    applyRmliSchema(db);
    const app = makeApp(db);
    const server = app.listen(0);
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const res = await fetch(`${baseUrl}/api/gli/forecast`);
      expect(res.status).toBe(200);
      const body = await res.json() as import("../../src/shared/gli-model-types").GliForecastPayload;
      expect(body.datasetSummary.goldBarsCount).toBe(0);
      expect(body.datasetSummary.vintagesSynced).toBe(false);
      expect(body.ensemble.gliScore).toBeNull();
      expect(body.ensemble.zoneId).toBe("neutral_abstain");
      expect(Object.keys(body.horizons)).toHaveLength(4);
      const direct = buildGliForecastPayload(db);
      expect(direct.generatedAt.length).toBeGreaterThan(0);
      clearGliForecastCache(db);
    } finally {
      server.close();
    }
  });

  it("непустая xauusd + пустая macro_vintage_obs → vintagesSynced false, контракт контуров", async () => {
    process.env.DATA_TOKEN = TOKEN;
    const db = new Database(":memory:");
    applyChartSchema(db);
    applyRmliSchema(db);
    const dates = Array.from({ length: 420 }, (_, i) => addDaysIso("2025-09-01", i));
    writeDailyCandles(db, "xauusd", "test_seed", dates.map((d, i) => ({
      date: d, open: 2600 + i * 0.1, high: 2601 + i * 0.1, low: 2599 + i * 0.1, close: 2600.5 + i * 0.1,
    })));
    const app = makeApp(db);
    const server = app.listen(0);
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const res = await fetch(`${baseUrl}/api/gli/forecast`);
      expect(res.status).toBe(200);
      const body = await res.json() as import("../../src/shared/gli-model-types").GliForecastPayload;
      expect(body.datasetSummary.goldBarsCount).toBe(420);
      expect(body.datasetSummary.vintagesSynced).toBe(false);
      for (const [id, c] of Object.entries(body.contours)) {
        expect(c.labelRu.length, id).toBeGreaterThan(5);
        expect(c.primaryHorizonDays).toBeGreaterThan(0);
        expect(c.admittedExogenousIds).toEqual(id === "macro_long" ? ["ust_slope_10y2y"] : []);
        expect(c.status).toBe("neutral_abstain");
        // macro_long с допущенным фактором на пустых винтажах честно abstain
        // по insufficient_features; пустые контуры — строго no_admitted_exogenous.
        expect(c.abstainReasons).toContain(id === "macro_long" ? "insufficient_features" : "no_admitted_exogenous");
      }
    } finally {
      server.close();
    }
  });
});
