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
import { buildGliBookComparison, captureGliForecastSnapshot, isPolymarketGold } from "../gli-snapshot";
import { BOOK_DDL } from "./gli-snapshot.test-helpers";
import type { ForecastRow } from "../gli-snapshot";
import { nearestObservation, scoreForecast } from "../score";
import { gliDatasetStateKey } from "../gli-dataset";
import type { GliForecastPayload } from "../../src/shared/gli-model-types";
import type { Forecast, Observation } from "../../src/shared/types";

const TOKEN = "test-data-token";
const AUTH = { Authorization: `Bearer ${TOKEN}` };
const MADE_AT = "2026-11-01T12:00:00Z";

;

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
        oosRmseRatio: 0.98, dmTStatVsAr: -2.5, dmPValueOneSided: 0.01, brierModel: 0.2, brierClimatology: 0.25,
        brierSkillScore: 0.2, directionalHitRate: 0.55, conformalCoverage80: 0.8, netReturnAnn: 0.05 },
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
    const score = scoreForecast(row, 3500, nearestObservation(allObs, row.made_at.slice(0, 10))?.value ?? null);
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
    // Золотой Polymarket-контракт — metric='event' (вероятность, а не цена).
    insertForecast(db, { source: "polymarket", metric: "event",
      author: "polymarket:will-gold-gc-hit-low-3500-by-end-of-december",
      predicted_value: 0.45, probability: 0.45, notes: "Gold futures contract" });
    insertForecast(db, { source: "polymarket", author: "polymarket:will-crude-oil-reach-a-new-all-time-high",
      probability: 0.02, notes: "Crude oil contract" });
    insertForecast(db, { source: "wgc", author: "wgc:q3", metric: "gold", predicted_value: 800, notes: null });
  });

  it("polymarketGold только золотой; polymarket total 1; event Brier-only; wgc по gold", () => {
    const audit = buildGliBookComparison(db);
    expect(audit.polymarketGold).toHaveLength(1);
    expect(audit.polymarketGold[0]!.author).toContain("gold");
    expect(audit.gliRecent).toHaveLength(1);
    const sources = audit.summaries.map((s) => s.source);
    expect(sources).toContain("gli_v1");
    expect(sources).toContain("polymarket");
    expect(sources).toContain("wgc");
    // P1-1 регрессия: нефтяной контракт отфильтрован → polymarket totalCount 1.
    const pm = audit.summaries.find((s) => s.source === "polymarket")!;
    expect(pm.totalCount).toBe(1);
    // metric='event' золотой контракт не сравнивается с XAU/USD: Brier-only.
    expect(pm.evaluatedCount).toBe(0);
    expect(pm.mae).toBeNull();
    expect(pm.meanBias).toBeNull();
    // WGC оценивается по своей метрике 'gold' (наблюдения gold, а не xauusd):
    // наблюдений gold нет → evaluatedCount 0, mae null (а не 2700 по xauusd-шкале).
    const wgc = audit.summaries.find((s) => s.source === "wgc")!;
    expect(wgc.totalCount).toBe(1);
    expect(wgc.evaluatedCount).toBe(0);
    expect(wgc.mae).toBeNull();
  });

  it("isPolymarketGold: gold-автор/notes → true; oil → false", () => {
    const row = (author: string, notes: string | null) => ({
      metric: "event" as const, source: "polymarket", author, target_date: "2026-12-31",
      predicted_value: 0.2, direction: null, probability: 0.2, made_at: "2026-12-01",
      horizon_days: 30, notes,
    });
    expect(isPolymarketGold(row("polymarket:will-gold-gc-hit-low", null))).toBe(true);
    expect(isPolymarketGold(row("polymarket:will-crude-oil-reach", "Will Crude Oil reach"))).toBe(false);
    expect(isPolymarketGold(row("polymarket:other-market", "Will Gold (GC) hit $3,500?"))).toBe(true);
  });

  it("wgc оценивается по своим gold-наблюдениям, если они есть", () => {
    db.prepare("INSERT INTO observations (metric, as_of_date, value, source) VALUES ('gold', ?, ?, 'test')")
      .run("2026-11-01", 8000);
    db.prepare("INSERT INTO observations (metric, as_of_date, value, source) VALUES ('gold', ?, ?, 'test')")
      .run("2026-11-29", 8100);
    const audit = buildGliBookComparison(db);
    const wgc = (audit.summaries as Array<{ source: string; totalCount: number; evaluatedCount: number; mae: number | null }>)
      .find((s) => s.source === "wgc")!;
    // mae 7300 = |8100 − 800| по gold-шкале (по xauusd было бы |3500 − 800| = 2700).
    expect(wgc.evaluatedCount).toBe(1);
    expect(wgc.mae).toBeCloseTo(7300, 6);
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
