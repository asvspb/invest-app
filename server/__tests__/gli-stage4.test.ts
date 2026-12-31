/**
 * @fileoverview GLI Этап G4: интеграционные тесты GL-T28/GL-T29 (docs/ai/
 * spec-gli-stage4.md §5) — резолюция Polymarket (Brier), маршруты
 * /api/gli/resolve-events и /api/gli/rub-bridge на :memory: SQLite.
 */

import Database from "better-sqlite3";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { applyRmliSchema } from "../rmli-schema";
import { ensureCbrFxHistorySchema } from "../cbr-fx-history";
import { writeDailyCandles } from "../chart-store";
import { registerGliRoutes } from "../gli-routes";
import { buildGliBookComparison } from "../gli-snapshot";
import {
  lookupEventResolution,
  parsePolymarketResolution,
  upsertEventResolution,
} from "../polymarket-resolve";
import { scoreForecast } from "../score";
import { gliDatasetStateKey } from "../gli-dataset";
import { extractRmliCnyHorizons } from "../gli-rub-bridge";
import { buildGliRubBridge } from "../../src/shared/gli-rub-bridge";
import { resolveClosedPolymarketEvents } from "../polymarket-resolve";
import { fetchWithTimeout } from "../http";
import type { Forecast } from "../../src/shared/types";
import type { RmliMarketForecast, RmliOosMetrics } from "../../src/shared/rmli-model-types";

const TOKEN = "test-data-token";
const AUTH = { Authorization: `Bearer ${TOKEN}` };
const TARGET_DATE = "2026-12-31";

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

const forecastRow = (author: string, probability: number): Forecast => ({
  id: 0, metric: "event", source: "polymarket", author,
  target_date: TARGET_DATE, predicted_value: probability,
  direction: null, probability, made_at: "2026-12-01T00:00:00Z", horizon_days: 30, notes: null,
});

const fcRow = (author: string, probability: number): Record<string, unknown> => ({
  metric: "event", source: "polymarket", author, target_date: TARGET_DATE,
  predicted_value: probability, direction: null, probability,
  made_at: "2026-12-01T00:00:00Z", horizon_days: 30, notes: null,
});

// GL-T28: parsePolymarketResolution, scoreForecast event, коллизии и аудит.
describe("GL-T28: Polymarket event resolution + Brier", () => {
  it("parsePolymarketResolution: закрытые крайние цены → 1/0, прочее → null", () => {
    expect(parsePolymarketResolution({ closed: true, outcomePrices: '["1","0"]' })).toBe(1);
    expect(parsePolymarketResolution({ closed: true, outcomePrices: ["0.002", "0.998"] })).toBe(0);
    expect(parsePolymarketResolution({ closed: false, outcomePrices: '["1","0"]' })).toBeNull();
    expect(parsePolymarketResolution({ closed: true, outcomePrices: '["0.55","0.45"]' })).toBeNull();
  });

  it("scoreForecast event: prob 0.45/actual 1 → brier 0.3025; 0.80/0 → 0.64; actual 3600 → null", () => {
    const hit = scoreForecast(forecastRow("polymarket:gold-a", 0.45), 1, null);
    expect(hit.brier).toBeCloseTo(0.3025, 6);
    expect(hit.actualValue).toBe(1);
    expect(hit.absError).toBeNull();
    expect(hit.pctError).toBeNull();
    expect(hit.directionHit).toBeNull();
    const miss = scoreForecast(forecastRow("polymarket:gold-a", 0.80), 0, null);
    expect(miss.brier).toBeCloseTo(0.64, 6);
    const spoof = scoreForecast(forecastRow("polymarket:gold-a", 0.45), 3600, null);
    expect(spoof.brier).toBeNull();
    expect(spoof.actualValue).toBeNull();
    expect(spoof.absError).toBeNull();
  });

  it("нет коллизий при одной target_date у двух контрактов; сквозной book-audit avgBrier", () => {
    const db = new Database(":memory:");
    db.exec(BOOK_DDL);
    upsertEventResolution(db, { author: "polymarket:gold-a", targetDate: TARGET_DATE, outcome: 1 });
    upsertEventResolution(db, { author: "polymarket:gold-b", targetDate: TARGET_DATE, outcome: 0 });
    expect(lookupEventResolution(db, "polymarket:gold-a", TARGET_DATE)).toBe(1);
    expect(lookupEventResolution(db, "polymarket:gold-b", TARGET_DATE)).toBe(0);
    insertEventForecast(db, fcRow("polymarket:gold-a", 0.45));
    insertEventForecast(db, fcRow("polymarket:gold-b", 0.20));
    const audit = buildGliBookComparison(db);
    const market = audit.summaries.find((s) => s.source === "polymarket")!;
    expect(market.brierSample).toBe(2);
    expect(market.avgBrier).toBe(0.1713);
    expect(market.evaluatedCount).toBe(0);
    expect(market.mae).toBeNull();
  });
});

function insertEventForecast(db: Database.Database, row: Record<string, unknown>): void {
  db.prepare(
    `INSERT INTO forecasts (metric, source, author, target_date, predicted_value, direction, probability, made_at, horizon_days, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(row.metric as string, row.source as string, row.author as string, row.target_date as string,
    row.predicted_value as number, row.direction as string | null, row.probability as number | null,
    row.made_at as string, row.horizon_days as number, row.notes as string | null);
}

// GL-T29: маршруты моста и резолюции.
describe("GL-T29: /api/gli/rub-bridge + /api/gli/resolve-events", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;

  beforeEach(() => {
    process.env.DATA_TOKEN = TOKEN;
    db = new Database(":memory:");
    applyChartSchema(db);
    applyRmliSchema(db);
    ensureCbrFxHistorySchema(db);
    db.exec(BOOK_DDL);
    // market_history_daily — источник ЦБ Au (₽/г) для моста XAU/RUB (пустая — lastPositive null).
    db.exec(`CREATE TABLE IF NOT EXISTS market_history_daily (
      series_id TEXT NOT NULL, trade_date TEXT NOT NULL, close REAL NOT NULL,
      source TEXT NOT NULL, fetched_at TEXT NOT NULL, PRIMARY KEY (series_id, trade_date))`);
    const today = new Date().toISOString().slice(0, 10);
    const dates = Array.from({ length: 420 }, (_, i) =>
      new Date(Date.parse(`${today}T00:00:00Z`) - (419 - i) * 86_400_000).toISOString().slice(0, 10));
    writeDailyCandles(db, "xauusd", "test_seed", dates.map((d, i) => ({
      date: d, open: 3600 - i * 0.05, high: 3601 - i * 0.05, low: 3599 - i * 0.05, close: 3600 - i * 0.05,
    })));
    const app = express();
    app.use(express.json());
    registerGliRoutes(app, db, { gapMs: 0, fetcher: async () => new Response("observation_date,DGS10\n", { status: 200 }) });
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => server.close());

  it("GET /api/gli/rub-bridge: 200 no-store, холодный RMLI, 4 горизонта", async () => {
    const keyBefore = gliDatasetStateKey(db);
    const res = await fetch(`${baseUrl}/api/gli/rub-bridge`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json() as {
      rmliFxAvailable: boolean; usdRubSpot: number | null;
      horizons: Array<{ horizonDays: number; fxMode: string }>;
    };
    expect(body.rmliFxAvailable).toBe(false);
    expect(body.usdRubSpot).toBeNull();
    expect(body.horizons).toHaveLength(4);
    expect(body.horizons.find((h) => h.horizonDays === 20)?.fxMode).toBe("rmli_cold_neutral");
    expect(body.horizons.find((h) => h.horizonDays === 63)?.fxMode).toBe("rmli_cold_neutral");
    expect(gliDatasetStateKey(db)).toBe(keyBefore);
  });

  it("POST /api/gli/resolve-events: 401 без токена; outcome 2 → 400; валидный → 200 manual", async () => {
    const denied = await fetch(`${baseUrl}/api/gli/resolve-events`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ author: "polymarket:gold-a", targetDate: TARGET_DATE, outcome: 1 }),
    });
    expect(denied.status).toBe(401);
    const badOutcome = await fetch(`${baseUrl}/api/gli/resolve-events`, {
      method: "POST", headers: { "content-type": "application/json", ...AUTH },
      body: JSON.stringify({ author: "polymarket:gold-a", targetDate: TARGET_DATE, outcome: 2 }),
    });
    expect(badOutcome.status).toBe(400);
    // P1-4: строгий тип outcome — null/true/"1"/отсутствие отклоняются (без Number()).
    for (const bad of [null, true, "1", undefined]) {
      const res = await fetch(`${baseUrl}/api/gli/resolve-events`, {
        method: "POST", headers: { "content-type": "application/json", ...AUTH },
        body: JSON.stringify({ author: "polymarket:gold-a", targetDate: TARGET_DATE, outcome: bad }),
      });
      expect(res.status).toBe(400);
    }
    const ok = await fetch(`${baseUrl}/api/gli/resolve-events`, {
      method: "POST", headers: { "content-type": "application/json", ...AUTH },
      body: JSON.stringify({ author: "polymarket:gold-a", targetDate: TARGET_DATE, outcome: 1 }),
    });
    expect(ok.status).toBe(200);
    const body = await ok.json() as { mode: string; saved: boolean; outcome: number };
    expect(body.mode).toBe("manual");
    expect(body.saved).toBe(true);
    expect(lookupEventResolution(db, "polymarket:gold-a", TARGET_DATE)).toBe(1);
  });
});

const EMPTY_OOS: RmliOosMetrics = {
  oosCount: 0, effectiveN: 0, maeModel: null, maeZeroExcess: null, brierModel: null,
  brierClimatology: null, brierSkillScore: null, directionalHitRate: null,
  netExcessReturnAnn: null, conformalCoverage80: null, gatePassed: false, gateReason: "no_oos",
};

function rmliRow(
  market: RmliMarketForecast["market"], horizonDays: RmliMarketForecast["horizonDays"],
  pointExcessLog: number | null, status: RmliMarketForecast["status"],
): RmliMarketForecast {
  return {
    market, horizonDays, status, abstainReasons: [], pointExcessLog,
    p10ExcessLog: null, p50ExcessLog: null, p90ExcessLog: null, probAboveCash: null,
    seOosLog: null, txCostLog: 0, topDrivers: [], oosPost2022: EMPTY_OOS, oosFull: EMPTY_OOS,
    selectedAlpha: null, activeFeatureCount: 0,
  };
}

// P1-1 регрессия: RMLI horizons = Record<21|63|126, forecast[]> — cny_rub извлекается и даёт прокси.
describe("GL-T29b: RMLI FX proxy adapter", () => {
  it("extractRmliCnyHorizons разворачивает вложенные массивы и фильтрует только cny_rub", () => {
    const horizons = {
      21: [rmliRow("imoex_tr", 21, 0.5, "above_cash"), rmliRow("cny_rub", 21, 0.0105, "above_cash")],
      63: [rmliRow("cny_rub", 63, 0.02, "above_cash")],
      126: [rmliRow("ofz_tr", 126, null, "abstain")],
    };
    const cny = extractRmliCnyHorizons(horizons);
    expect(cny.map((f) => [f.horizonDays, f.market])).toEqual([[21, "cny_rub"], [63, "cny_rub"]]);
    const out = buildGliRubBridge({
      gli: { asOf: "2026-12-31", lastCloseUsd: 3600, horizons: [
        { horizonDays: 20, status: "below_baseline", pointLog: 0.02, p10Log: -0.02, p90Log: 0.06 },
        { horizonDays: 63, status: "below_baseline", pointLog: 0.05, p10Log: -0.03, p90Log: 0.13 },
      ] },
      rmli: { asOf: "2026-12-31", horizons: cny },
      usdRubSpot: 90, usdRubAsOf: "2026-12-31", cbrGoldRubPerGram: null, fxAnnualVol60d: 0.16,
    });
    const h20 = out.horizons.find((h) => h.horizonDays === 20)!;
    const h63 = out.horizons.find((h) => h.horizonDays === 63)!;
    expect(h20.fxMode).toBe("rmli_cny_rub_proxy");
    expect(h20.fxLog).toBeCloseTo(0.0105 * (20 / 21), 6);
    expect(h63.fxMode).toBe("rmli_cny_rub_proxy");
    expect(h63.fxLog).toBeCloseTo(0.02, 6);
  });
});

// P1-3: resolveClosedPolymarketEvents — инъецированный fetcher, повторы, ошибки.
describe("GL-T28b: resolveClosedPolymarketEvents", () => {
  it("резолвит закрытый контракт, повторный синк не дублирует и не дёргает сеть", async () => {
    const db = new Database(":memory:");
    db.exec(BOOK_DDL);
    insertEventForecast(db, fcRow("polymarket:will-gold-x", 0.45));
    const calls: string[] = [];
    const fetcher: typeof fetchWithTimeout = async (url) => {
      calls.push(url);
      return new Response(JSON.stringify([{ closed: true, outcomePrices: '["1","0"]' }]), { status: 200 });
    };
    const first = await resolveClosedPolymarketEvents(db, fetcher);
    expect(first.checked).toBe(1);
    expect(first.resolved).toBe(1);
    expect(first.errors).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("slug=will-gold-x");
    expect(lookupEventResolution(db, "polymarket:will-gold-x", TARGET_DATE)).toBe(1);
    const second = await resolveClosedPolymarketEvents(db, fetcher);
    expect(second.checked).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it("HTTP-ошибка Gamma API попадает в errors и не роняет батч; slug из notes как fallback", async () => {
    const db = new Database(":memory:");
    db.exec(BOOK_DDL);
    insertEventForecast(db, { ...fcRow("polymarket:", 0.30), notes: "see https://polymarket.com/market/will-gold-y" });
    let calledUrl = "";
    const fetcher: typeof fetchWithTimeout = async (url) => {
      calledUrl = url;
      return new Response("ошибка", { status: 500 });
    };
    const summary = await resolveClosedPolymarketEvents(db, fetcher);
    expect(calledUrl).toContain("slug=will-gold-y");
    expect(summary.errors).toHaveLength(1);
    expect(summary.resolved).toBe(0);
    expect(summary.errors[0]).toContain("gamma HTTP 500");
    expect(lookupEventResolution(db, "polymarket:", TARGET_DATE)).toBeNull();
  });
});
