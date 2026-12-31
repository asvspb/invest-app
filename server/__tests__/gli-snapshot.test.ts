/**
 * @fileoverview GLI Этап G3: golden-кейсы GL-T24..GL-T26 (docs/ai/spec-gli-stage3.md
 * §5) на :memory: SQLite — полный цикл снимок→scoreForecast (полярность Brier),
 * аудит Polymarket/WGC, HTTP-маршруты, checksum кэша, TD-49 = 0.
 */

import Database from "better-sqlite3";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { applyRmliSchema } from "../rmli-schema";
import { writeDailyCandles } from "../chart-store";
import { registerGliRoutes } from "../gli-routes";
import { buildGliBookComparison, captureGliForecastSnapshot } from "../gli-snapshot";
import { nearestObservation, scoreForecast } from "../score";
import { gliDatasetStateKey } from "../gli-dataset";
import type { GliForecastPayload } from "../../src/shared/gli-model-types";
import type { Forecast, Observation } from "../../src/shared/types";

const TOKEN = "test-data-token";
const AUTH = { Authorization: `Bearer ${TOKEN}` };
const MADE_AT = "2026-11-01T12:00:00Z";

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

/** Ось xauusd, заканчивающаяся на asOf с ценой 3600. */
function seedGoldAxis(db: Database.Database, asOf: string, close: number): void {
  applyChartSchema(db);
  const dates: string[] = [];
  const base = Date.parse(`${asOf}T00:00:00Z`);
  for (let i = 119; i >= 0; i -= 1) dates.push(new Date(base - i * 86_400_000).toISOString().slice(0, 10));
  writeDailyCandles(db, "xauusd", "test_seed", dates.map((d) => ({ date: d, open: close, high: close, low: close, close })));
}

function stubPayload(asOf: string, lastCloseUsd: number): GliForecastPayload {
  const horizons = {} as GliForecastPayload["horizons"];
  for (const h of [1, 5, 20, 63] as const) {
    horizons[h] = {
      horizonDays: h, status: (h === 20 ? "below_baseline" : "neutral_abstain") as "below_baseline",
      abstainReasons: h === 20 ? [] : ["no_admitted_exogenous"],
      pointLog: h === 20 ? -0.02 : null, p10Log: null, p50Log: h === 20 ? -0.02 : null, p90Log: null,
      probUp: h === 20 ? 0.40 : null, seOosLog: null, expectedMovePct: null,
      channelCovers: { bars: false, oms: false, fund: false, exchange: false },
      volatility: { modelUsed: "har_rv", annualVolForecast: 0.15, horizonVolLog: 0.03, atr15LogThreshold: 0.04,
        bigMoveProb: 0.13, ratio5to20: 1, regime: "normal", regimeLabelRu: "Норма" },
      topDrivers: [], invalidationRu: "Условие отмены наблюдения: коридор не определён.",
      oosPost2022: { oosCount: 200, gatePassed: true, effectiveN: 0, oosRmseAr: 1, oosRmseModel: 0.98,
        oosRmseRatio: 0.98, dmTStatVsAr: -2.5, dmPValueOneSided: 0.01, brierModel: 0.2,
        brierClimatology: 0.25, brierSkillScore: 0.2, directionalHitRate: 0.55,
        conformalCoverage80: 0.8, netReturnAnn: 0.05 },
      oosFull: { oosCount: 0, effectiveN: 0, oosRmseAr: 0, oosRmseModel: 0, oosRmseRatio: 1, dmTStatVsAr: 0,
        dmPValueOneSided: 1, brierModel: 0, brierClimatology: 0, brierSkillScore: 0, directionalHitRate: 0,
        conformalCoverage80: 0, netReturnAnn: 0, gatePassed: false },
      selectedAlpha: 0.25,
    };
  }
  return {
    asOf, lastCloseUsd, generatedAt: MADE_AT,
    ensemble: { gliScore: -50, zoneId: "moderate_pressure", zoneLabelRu: "Умеренное давление факторов",
      activeContourCount: 1, totalContourCount: 3, covarianceNormFactor: 1 },
    descriptiveState: { subindices: { dollar_pressure: 0, real_yield_pressure: 0, liquidity_pulse: 0,
      risk_vol_regime: 0, physical_sovereign: 0, positioning_cot: 0 },
      sovereignPremium: { zScore: 0, ewmaStreakBars: 100, warmupComplete: true } },
    contours: {
      market_short: { contour: "market_short", labelRu: "Краткосрочный", primaryHorizonDays: 5, admittedExogenousIds: [],
        status: "neutral_abstain", abstainReasons: ["no_admitted_exogenous"], pointLog: null, probUp: null,
        standardizedSignal: null, oosPost2022: horizons[20].oosPost2022, topDrivers: [] },
      intermarket_mid: { contour: "intermarket_mid", labelRu: "Среднесрочный", primaryHorizonDays: 20,
        admittedExogenousIds: [], status: "neutral_abstain", abstainReasons: ["no_admitted_exogenous"],
        pointLog: null, probUp: null, standardizedSignal: null, oosPost2022: horizons[20].oosPost2022, topDrivers: [] },
      macro_long: { contour: "macro_long", labelRu: "Долгосрочный", primaryHorizonDays: 20,
        admittedExogenousIds: ["ust_slope_10y2y"], status: "below_baseline", abstainReasons: [],
        pointLog: -0.02, probUp: 0.40, standardizedSignal: null, oosPost2022: horizons[20].oosPost2022, topDrivers: [] },
    },
    horizons,
    datasetSummary: { goldBarsCount: 120, availableCandidates: 20, totalCandidates: 20,
      vintagesSynced: true, admittedCandidates: ["ust_slope_10y2y"] },
    disclaimer: "Статистическая витрина.",
  };
}

const insertForecast = (db: Database.Database, f: Partial<Forecast>): void => {
  db.prepare(
    `INSERT INTO forecasts (metric, source, author, target_date, predicted_value, direction, probability, made_at, horizon_days, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(f.metric ?? "xauusd", f.source ?? "gli_v1", f.author ?? null, f.target_date ?? "2026-11-29",
    f.predicted_value ?? 3528.72, f.direction ?? "down", f.probability ?? 0.6, f.made_at ?? MADE_AT,
    f.horizon_days ?? 20, f.notes ?? null);
};

const insertObs = (db: Database.Database, date: string, value: number, source = "test"): void => {
  db.prepare("INSERT INTO observations (metric, as_of_date, value, source) VALUES ('xauusd', ?, ?, ?)")
    .run(date, value, source);
};

// GL-T24: полный цикл снимок → scoreForecast (полярность Brier) + идемпотентность.
describe("GL-T24: snapshot → scoreForecast cycle", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(":memory:");
    db.exec(BOOK_DDL);
    seedGoldAxis(db, "2026-11-01", 3600);
  });

  it("h=20 below/probUp 0.40 → created, target 2026-11-29; score: hit=true, brier=0.16", () => {
    const result = captureGliForecastSnapshot(db, 20, MADE_AT, stubPayload("2026-11-01", 3600));
    expect(result.created).toBe(true);
    expect(result.targetDate).toBe("2026-11-29");
    expect(result.observationsUpserted).toBe(120);
    const row = db.prepare("SELECT * FROM forecasts WHERE source = 'gli_v1'").get() as Forecast;
    expect(row.predicted_value).toBeCloseTo(3528.72, 2);
    expect(row.direction).toBe("down");
    expect(row.probability).toBeCloseTo(0.60, 6);
    insertObs(db, "2026-11-29", 3500);
    const allObs = db.prepare("SELECT * FROM observations WHERE metric = 'xauusd' ORDER BY as_of_date").all() as Observation[];
    const baseline = nearestObservation(allObs, row.made_at.slice(0, 10));
    const score = scoreForecast(row, 3500, baseline?.value ?? null);
    expect(score.directionHit).toBe(true);
    expect(score.brier).toBeCloseTo(0.16, 6);
  });

  it("недельная идемпотентность: повторный вызов → created: false", () => {
    captureGliForecastSnapshot(db, 20, MADE_AT, stubPayload("2026-11-01", 3600));
    const second = captureGliForecastSnapshot(db, 20, MADE_AT, stubPayload("2026-11-01", 3600));
    expect(second.created).toBe(false);
  });

  it("cadence: 4 дня → created: false (target тот же); 8 дней + другой горизонт → created: true", () => {
    captureGliForecastSnapshot(db, 20, MADE_AT, stubPayload("2026-11-01", 3600));
    const fourDays = captureGliForecastSnapshot(db, 20, "2026-11-05T12:00:00Z", stubPayload("2026-11-05", 3620));
    expect(fourDays.created).toBe(false);
    // stubPayload даёт pointLog только h=20; для h=63 нужен направленный горизонт.
    const h63Payload = stubPayload("2026-11-09", 3640);
    h63Payload.horizons[63] = { ...h63Payload.horizons[63], status: "below_baseline", pointLog: -0.02, probUp: 0.4, abstainReasons: [] };
    const eightDays = captureGliForecastSnapshot(db, 63, "2026-11-09T12:00:00Z", h63Payload);
    expect(eightDays.created).toBe(true);
    expect(eightDays.targetDate).toBe("2027-02-08");
  });

  it("устаревшая ось xauusd (> 7 дн.) → observations пишутся, forecasts нет", () => {
    const result = captureGliForecastSnapshot(db, 20, "2026-12-15T12:00:00Z", stubPayload("2026-11-01", 3600));
    expect(result.created).toBe(false);
    expect(result.reason).toBe("stale_gold_axis");
    expect(result.observationsUpserted).toBe(120);
    expect((db.prepare("SELECT COUNT(*) AS n FROM forecasts").get() as { n: number }).n).toBe(0);
  });
});

// GL-T25: аудит Книги (gli_v1 vs Polymarket gold + WGC) и фильтрация не-золотых.
describe("GL-T25: book comparison + stale guard", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(":memory:");
    db.exec(BOOK_DDL);
    seedGoldAxis(db, "2026-11-01", 3600);
    insertObs(db, "2026-11-01", 3600, "test");
    insertObs(db, "2026-11-29", 3500, "test");
    insertForecast(db, { source: "gli_v1", author: "gli:h20" });
    insertForecast(db, { source: "polymarket", author: "polymarket:will-gold-gc-hit-low-3500-by-end-of-december",
      probability: 0.45, notes: "Gold futures contract" });
    insertForecast(db, { source: "polymarket", author: "polymarket:will-crude-oil-reach-a-new-all-time-high",
      probability: 0.02, notes: "Crude oil contract" });
    insertForecast(db, { source: "wgc", author: "wgc:q3", metric: "gold", predicted_value: 800, notes: null });
  });

  it("polymarketGold содержит только золотой контракт; summaries по 3 источникам", () => {
    const audit = buildGliBookComparison(db);
    expect(audit.polymarketGold).toHaveLength(1);
    expect(audit.polymarketGold[0]!.author).toContain("gold");
    expect(audit.gliRecent).toHaveLength(1);
    const sources = (audit.summaries as Array<{ source: string }>).map((s) => s.source);
    expect(sources).toContain("gli_v1");
    expect(sources).toContain("polymarket");
    expect(sources).toContain("wgc");
  });

  it("stale: nowIso > asOf + 7 дн. → вставка в forecasts пропускается", () => {
    const near = captureGliForecastSnapshot(db, 20, "2026-11-05T12:00:00Z", stubPayload("2026-11-01", 3600));
    expect(near.created).toBe(false); // target 2026-11-29 уже записан beforeEach — идемпотентность
    expect(near.reason).toBeUndefined();
    const stale = captureGliForecastSnapshot(db, 20, "2027-01-15T12:00:00Z", stubPayload("2026-11-01", 3600));
    expect(stale.created).toBe(false);
    expect(stale.reason).toBe("stale_gold_axis");
  });
});

// GL-T26: HTTP-маршруты, checksum кэша, TD-49.
describe("GL-T26: /api/gli/snapshot + /api/gli/book-audit + checksum", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;
  const today = new Date().toISOString().slice(0, 10);
  const dates = Array.from({ length: 420 }, (_, i) =>
    new Date(Date.parse(`${today}T00:00:00Z`) - (419 - i) * 86_400_000).toISOString().slice(0, 10));
  const vrows = dates.flatMap((d, i) => [
    { series_id: "fred_dgs10", obs_date: d, value: 4.2 - 0.001 * i },
    { series_id: "fred_dgs2", obs_date: d, value: 4.0 - 0.001 * i },
  ]);

  beforeEach(() => {
    process.env.DATA_TOKEN = TOKEN;
    db = new Database(":memory:");
    applyChartSchema(db);
    applyRmliSchema(db);
    db.exec(BOOK_DDL);
    // Свежая ось (до сегодня) + винтажи dgs10/dgs2 → макро-контур даёт pointLog,
    // чтобы POST /api/gli/snapshot реально создавал прогноз (201).
    writeDailyCandles(db, "xauusd", "test_seed", dates.map((d, i) => ({
      date: d, open: 3600 - i * 0.05, high: 3601 - i * 0.05, low: 3599 - i * 0.05, close: 3600 - i * 0.05,
    })));
    const vinsert = db.prepare(`INSERT INTO macro_vintage_obs (series_id, obs_date, pub_date, available_at, revision_seq, value, source)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    db.transaction(() => { for (const r of vrows) vinsert.run(r.series_id, r.obs_date, r.obs_date, r.obs_date, 0, r.value, "test_seed"); })();
    const app = express();
    app.use(express.json());
    registerGliRoutes(app, db, { gapMs: 0, fetcher: async () => new Response("observation_date,DGS10\n", { status: 200 }) });
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => server.close());

  it("401 без токена; horizon 99 → 400; валидный → 201 затем 200", async () => {
    const denied = await fetch(`${baseUrl}/api/gli/snapshot`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    });
    expect(denied.status).toBe(401);
    const bad = await fetch(`${baseUrl}/api/gli/snapshot`, {
      method: "POST", headers: { "content-type": "application/json", ...AUTH }, body: JSON.stringify({ horizon: 99 }),
    });
    expect(bad.status).toBe(400);
    const ok = await fetch(`${baseUrl}/api/gli/snapshot`, {
      method: "POST", headers: { "content-type": "application/json", ...AUTH }, body: "{}",
    });
    expect(ok.status).toBe(201);
    const again = await fetch(`${baseUrl}/api/gli/snapshot`, {
      method: "POST", headers: { "content-type": "application/json", ...AUTH }, body: "{}",
    });
    expect(again.status).toBe(200);
  });

  it("GET /api/gli/book-audit → 200; checksum: ревизия value меняет ключ кэша", async () => {
    const audit = await fetch(`${baseUrl}/api/gli/book-audit`);
    expect(audit.status).toBe(200);
    const body = await audit.json() as { summaries: unknown[] };
    expect(Array.isArray(body.summaries)).toBe(true);
    const key1 = gliDatasetStateKey(db);
    // Ревизия значения винтажа на месте (COUNT/MAX не меняются) — меняет checksum.
    db.prepare("UPDATE macro_vintage_obs SET value = 4.33 WHERE series_id = 'fred_dgs10' AND obs_date = ?")
      .run(dates[0]!);
    expect(gliDatasetStateKey(db)).not.toBe(key1);
    const candleCount = (db.prepare("SELECT COUNT(*) AS n FROM chart_candles_daily WHERE ticker = 'xauusd'").get() as { n: number }).n;
    expect(candleCount).toBe(420);
  });
});
