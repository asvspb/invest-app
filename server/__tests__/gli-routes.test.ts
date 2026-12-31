/**
 * @fileoverview GLI Этап G1B: golden-тесты GL-T8..GL-T11 (docs/ai/spec-gli-stage1.md
 * §5) на :memory: SQLite, 0 живой сети — fetcher инжектируется.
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
import { buildGliCandidateFeatures, readGoldAxis } from "../gli-dataset";
import { computeCotCrowding } from "../../src/shared/gli-factors";
import { parseFredCsv, parseCftcGoldJson, refreshGliVintages, fridayOfIsoWeek,
  syncFredGliSeries, FRED_GLI_SERIES, addDaysIso } from "../gli-fred-cftc";
import { projectVintageAsOf } from "../../src/shared/rmli-transforms";

const TOKEN = "test-data-token";
const AUTH = { Authorization: `Bearer ${TOKEN}` };
const FRED_GLI_CSV = "observation_date,DFII10\n2026-12-24,2.87\n2026-12-25,\n2026-12-28,.\n";

const CFTC_ROWS = [
  {
    report_date_as_yyyy_mm_dd: "2026-12-15T00:00:00.000",
    open_interest_all: "321123",
    m_money_positions_long_all: "150000",
    m_money_positions_short_all: "40000",
    prod_merc_positions_long: "80000",
    prod_merc_positions_short: "60000",
  },
  {
    report_date_as_yyyy_mm_dd: "2026-12-28T00:00:00.000",
    open_interest_all: "322000",
    m_money_positions_long_all: "160000",
    m_money_positions_short_all: "45000",
    prod_merc_positions_long: "81000",
    prod_merc_positions_short: "61000",
  },
];

const resp = (body: string): Response => new Response(body, { status: 200 });

describe("GL-T8: FRED Public CSV parser", () => {
  it("observation_date + пустая ячейка праздника → ровно 1 запись, availableAt +1 день", async () => {
    const parsed = parseFredCsv(FRED_GLI_CSV);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toEqual({ obsDate: "2026-12-24", value: 2.87 });
    const db = new Database(":memory:");
    applyRmliSchema(db);
    const def = FRED_GLI_SERIES.find((s) => s.id === "fred_dfii10")!;
    const n = await syncFredGliSeries(db, def, "2007-01-01", async () => resp(FRED_GLI_CSV));
    expect(n).toBe(1);
    const rows = readVintageSeries(db, "fred_dfii10");
    expect(rows[0]!.obsDate).toBe("2026-12-24");
    expect(rows[0]!.value).toBe(2.87);
    expect(rows[0]!.availableAt).toBe("2026-12-25");
    expect(rows[0]!.pubDate).toBe("2026-12-25");
  });

  it("HTML challenge/ошибка вместо CSV бросает исключение", () => {
    expect(() => parseFredCsv("<!DOCTYPE html><html>rate limited</html>")).toThrow();
  });
});

describe("GL-T9: CFTC Socrata JSON + пятнично-субботний барьер", () => {
  const db = new Database(":memory:");
  const axis = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21"];

  beforeEach(() => applyRmliSchema(db));

  it("строковые числа распарсены, prod_merc без _all", () => {
    const parsed = parseCftcGoldJson(CFTC_ROWS);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual({ obsDate: "2026-12-15", oi: 321123, mmNet: 110000, prodNet: 20000 });
  });

  it("отчёт недели не виден пн–пт, виден в следующий понедельник", async () => {
    const def = FRED_GLI_SERIES[0]!;
    expect(def.id).toBe("fred_dfii10");
    expect(fridayOfIsoWeek("2026-12-15")).toBe("2026-12-18");
    expect(fridayOfIsoWeek("2026-12-28")).toBe("2027-01-01");
    // P2: выходные мапятся на прошедшую пятницу той же ISO-недели.
    expect(fridayOfIsoWeek("2026-12-19")).toBe("2026-12-18");
    expect(fridayOfIsoWeek("2026-12-20")).toBe("2026-12-18");
    // Пишем CFTC-винтажи через синк с инжектированным fetcher.
    await refreshGliVintages(db, {
      full: true,
      gapMs: 0,
      fetcher: async (url: string) => {
        if (url.includes("publicreporting.cftc.gov")) return resp(JSON.stringify(CFTC_ROWS));
        return resp(FRED_GLI_CSV);
      },
    });
    const obs = readVintageSeries(db, "cftc_gold_mm_net");
    expect(obs.length).toBeGreaterThanOrEqual(2);
    const projected = projectVintageAsOf(obs, axis, 21, "close_same_day");
    // Отчёт от 2026-12-15 доступен с субботы 2026-12-19: пн–пт недели не видят.
    expect(projected.slice(0, 5).every((x) => x === null)).toBe(true);
    expect(projected[5]).not.toBeNull();
  });
});

describe("GL-T10: инкрементальный cosd/$where и изоляция сбоя ряда", () => {
  it("повторный синк передаёт cosd= от MAX(obs_date); HTTP 500 одного ряда изолируется", async () => {
    const db = new Database(":memory:");
    applyRmliSchema(db);
    const urls: string[] = [];
    const fetcher = async (url: string): Promise<Response> => {
      urls.push(url);
      if (url.includes("DFII10")) return new Response("boom", { status: 500 });
      if (url.includes("publicreporting.cftc.gov")) return resp(JSON.stringify(CFTC_ROWS));
      return resp("observation_date,VAL\n2026-03-02,1.5\n");
    };
    const first = await refreshGliVintages(db, { full: true, gapMs: 0, fetcher });
    expect(first.failed).toContain("fred_dfii10");
    expect(first.synced.fred_dgs2).toBeGreaterThan(0);
    expect(urls[0]).toContain("cosd=2007-01-01");
    urls.length = 0;
    const second = await refreshGliVintages(db, { gapMs: 0, fetcher });
    expect(second.failed).toContain("fred_dfii10");
    const dgs2Urls = urls.filter((u) => u.includes("DGS2"));
    expect(dgs2Urls[0]).toContain(`cosd=${addDaysIso("2026-03-02", 0)}`);
    const cftcUrl = urls.find((u) => u.includes("publicreporting.cftc.gov"))!;
    expect(cftcUrl).toContain("$where=report_date_as_yyyy_mm_dd>='2026-12-28'");
    expect(readVintageSeries(db, "fred_dgs2").length).toBeGreaterThan(0);
  });
});

describe("FIX P1-2: шарниры COT в датасете совпадают с computeCotCrowding", () => {
  it("cot_washed_short /15 и cot_crowded_long /15 — поэлементная сверка", () => {
    const db = new Database(":memory:");
    applyChartSchema(db);
    applyRmliSchema(db);
    const n = 300;
    const dates = Array.from({ length: n }, (_, i) => addDaysIso("2025-01-01", i));
    writeDailyCandles(db, "xauusd", "test_seed", dates.map((d, i) => ({
      date: d, open: 2600 + i, high: 2610 + i, low: 2590 + i, close: 2605 + i,
    })));
    const rows = dates.flatMap((d, i) => {
      const net = -100 + (400 * i) / (n - 1); // netPctOi: −0.10 … +0.30
      return [
        { seriesId: "cftc_gold_oi", obsDate: d, pubDate: d, availableAt: d, revisionSeq: 0, value: 1000, source: "test_seed" },
        { seriesId: "cftc_gold_mm_net", obsDate: d, pubDate: d, availableAt: d, revisionSeq: 0, value: net, source: "test_seed" },
      ];
    });
    upsertVintageBatch(db, rows);
    const axis = readGoldAxis(db);
    const features = buildGliCandidateFeatures(db, axis);
    const expected = computeCotCrowding({
      mmLong: dates.map((_, i) => (-100 + (400 * i) / (n - 1)) * 1000 + 5000),
      mmShort: dates.map(() => 5000),
      openInterest: dates.map(() => 1000),
    });
    for (let t = 0; t < n; t += 1) {
      const gotCrowded = features.cot_crowded_long[t] ?? null;
      const gotWashed = features.cot_washed_short[t] ?? null;
      if (gotCrowded === null || expected.crowdedLong[t] === null) {
        expect(gotCrowded).toBeNull();
      } else {
        expect(gotCrowded).toBeCloseTo(expected.crowdedLong[t]!, 10);
      }
      if (gotWashed === null || expected.washedShort[t] === null) {
        expect(gotWashed).toBeNull();
      } else {
        expect(gotWashed).toBeCloseTo(expected.washedShort[t]!, 10);
      }
    }
    // На монотонном растущем ряде текущая точка — максимум окна: перегрев 1.0.
    expect(features.cot_crowded_long[119]).toBeCloseTo(1, 10);
    expect(features.cot_washed_short[119]).toBe(0);
  });
});

describe("GL-T11: HTTP /api/gli/*, requireWriteAccess и TD-49", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;

  beforeEach(() => {
    process.env.DATA_TOKEN = TOKEN;
    db = new Database(":memory:");
    applyChartSchema(db);
    applyRmliSchema(db);
    const dates = Array.from({ length: 30 }, (_, i) => addDaysIso("2026-06-01", i));
    writeDailyCandles(db, "xauusd", "test_seed", dates.map((d, i) => ({
      date: d, open: 2600 + i, high: 2610 + i, low: 2590 + i, close: 2605 + i,
    })));
    const app = express();
    app.use(express.json());
    registerGliRoutes(app, db, { gapMs: 0, fetcher: async () => resp(FRED_GLI_CSV) });
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => server.close());

  it("GET /api/gli/dataset-status → 200 no-store с покрытием кандидатов", async () => {
    const res = await fetch(`${baseUrl}/api/gli/dataset-status`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json() as { goldBarsCount: number; candidates: Array<{ candidateId: string }>; disclaimer: string };
    expect(body.goldBarsCount).toBe(30);
    expect(body.candidates).toHaveLength(20);
    expect(body.disclaimer).toContain("не являются инвестиционной рекомендацией");
  });

  it("POST /api/gli/sync-vintages: без токена 401, с токеном 200; TD-49 = 0", async () => {
    const candleCount = (db.prepare("SELECT COUNT(*) AS n FROM chart_candles_daily").get() as { n: number }).n;
    const denied = await fetch(`${baseUrl}/api/gli/sync-vintages`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    });
    expect(denied.status).toBe(401);
    const allowed = await fetch(`${baseUrl}/api/gli/sync-vintages`, {
      method: "POST",
      headers: { "content-type": "application/json", ...AUTH },
      body: JSON.stringify({ full: true }),
    });
    expect(allowed.status).toBe(200);
    const result = await allowed.json() as { synced: Record<string, number>; failed: string[] };
    expect(Object.keys(result.synced).length).toBeGreaterThan(0);
    const candleCountAfter = (db.prepare("SELECT COUNT(*) AS n FROM chart_candles_daily").get() as { n: number }).n;
    expect(candleCountAfter).toBe(candleCount);
  });
});
