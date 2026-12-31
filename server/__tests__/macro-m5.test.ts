import express from "express";
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyPortfolioSchema } from "../portfolio-schema";
import { applyChartSchema } from "../chart-schema";
import { captureMacroPassport } from "../macro-passport";
import { captureMarketImpliedForecast } from "../market-implied-snapshot";
import { formatMacroPassportSummary, parseMacroPassport, MACRO_PASSPORT_VERSION } from "../../src/shared/macro-passport";
import { computeErpSnapshot } from "../../src/shared/equity-risk-premium";
import type { DailyCandle } from "../../src/shared/candles-aggregate";

const holder = vi.hoisted(() => ({ db: null as Database.Database | null }));

vi.mock("../db", () => ({ getDb: () => holder.db }));
vi.mock("../portfolio-policy-guard", () => ({
  loadPolicyHistory: () => null,
  validatePolicyForActivation: () => ({ overallStatus: "PASS", gates: [] }),
}));

import { registerPortfolioRoutes } from "../portfolio-routes";
import { registerForecastRoutes } from "../forecastRoutes";

const LEGACY_POLICY_DDL = `
CREATE TABLE IF NOT EXISTS policy_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version_label TEXT NOT NULL UNIQUE,
  approved_at TEXT NOT NULL,
  as_of_date TEXT NOT NULL,
  anchor_key_rate REAL NOT NULL,
  d_stop REAL NOT NULL,
  d_buffer REAL NOT NULL,
  profile_json TEXT NOT NULL,
  weights_json TEXT NOT NULL,
  gates_json TEXT NOT NULL,
  notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_policy_active ON policy_versions(is_active);
`;

const FORECAST_BOOK_DDL = `
CREATE TABLE IF NOT EXISTS forecasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  metric TEXT NOT NULL, source TEXT NOT NULL, author TEXT, target_date TEXT NOT NULL,
  predicted_value REAL NOT NULL, direction TEXT, probability REAL, made_at TEXT NOT NULL,
  horizon_days INTEGER NOT NULL, notes TEXT
);
CREATE TABLE IF NOT EXISTS observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  metric TEXT NOT NULL, as_of_date TEXT NOT NULL, value REAL NOT NULL, source TEXT NOT NULL,
  UNIQUE(metric, as_of_date, source)
);
`;

function insertCandle(db: Database.Database, ticker: string, date: string, close: number): void {
  db.prepare(
    "INSERT INTO chart_candles_daily (ticker, source, trade_date, open, high, low, close) VALUES (?, 'test', ?, ?, ?, ?, ?)",
  ).run(ticker, date, close, close, close, close);
}

function synRowCount(db: Database.Database): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'").get() as { n: number }).n;
}

async function postJson(
  app: express.Express,
  path: string,
  body: unknown,
): Promise<{ status: number; body: Record<string, unknown>; headers: Headers }> {
  const srv = app.listen(0);
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  try {
    const resp = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: resp.status, body: (await resp.json()) as Record<string, unknown>, headers: resp.headers };
  } finally {
    srv.close();
  }
}

async function getJson(app: express.Express, path: string): Promise<{ status: number; body: Record<string, unknown>; headers: Headers }> {
  const srv = app.listen(0);
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  try {
    const resp = await fetch(`http://127.0.0.1:${port}${path}`);
    return { status: resp.status, body: (await resp.json()) as Record<string, unknown>, headers: resp.headers };
  } finally {
    srv.close();
  }
}

let db: Database.Database;

beforeEach(() => {
  db = new Database(":memory:");
  holder.db = db;
});

/** SRV-MP1: миграция старой таблицы + POST /api/portfolio/policies сохраняет паспорт; TD-49 = 0. */
describe("macro M5 SRV-MP1: policy_versions migration and POST /policies", () => {
  it("adds macro_passport_json idempotently without losing rows and stores a passport on POST", async () => {
    db.exec(LEGACY_POLICY_DDL);
    db.prepare(
      "INSERT INTO policy_versions (version_label, approved_at, as_of_date, anchor_key_rate,"
      + " d_stop, d_buffer, profile_json, weights_json, gates_json, is_active)"
      + " VALUES ('legacy', '2026-01-01T00:00:00.000Z', '2026-01-01', 16, 0.09, 0.02, '{}', '{}', '{}', 0)",
    ).run();
    applyChartSchema(db);
    insertCandle(db, "RU02Y", "2026-12-24", 15.5);
    insertCandle(db, "RU10Y", "2026-12-24", 16.2);
    insertCandle(db, "KEYRATE", "2026-12-24", 16.0);
    insertCandle(db, "RUSFAR", "2026-12-24", 16.1);

    applyPortfolioSchema(db);
    const columns = db.prepare("PRAGMA table_info(policy_versions)").all() as Array<{ name: string }>;
    expect(columns.some((column) => column.name === "macro_passport_json")).toBe(true);
    expect((db.prepare("SELECT COUNT(*) AS n FROM policy_versions").get() as { n: number }).n).toBe(1);
    applyPortfolioSchema(db);
    const columnsAfter = db.prepare("PRAGMA table_info(policy_versions)").all() as Array<{ name: string }>;
    expect(columnsAfter.filter((column) => column.name === "macro_passport_json").length).toBe(1);

    const app = express();
    app.use(express.json());
    registerPortfolioRoutes(app);
    const resp = await postJson(app, "/api/portfolio/policies", {
      versionLabel: "m5-test",
      asOfDate: "2026-12-24",
      anchorKeyRate: 16,
      dStop: 0.089,
      dBuffer: 0.02,
      profile: { capitalRub: 1_000_000 },
      weights: { money_market: 1 },
    });
    expect(resp.status).toBe(201);
    const policy = resp.body.policy as { macro_passport_json: string | null; id: number };
    const passport = parseMacroPassport(policy.macro_passport_json);
    expect(passport?.version).toBe(MACRO_PASSPORT_VERSION); // v2 с Этапа R4A (RM-T25)
    expect(passport?.stress?.level).toBeDefined();
    expect(passport?.stress?.zcycSlope10y2yPp).toBeCloseTo(0.7, 5);
    // TD-49: захват паспорта строго локален — ни одной синтетической записи в истории.
    expect(synRowCount(db)).toBe(0);
    expect((db.prepare("SELECT COUNT(*) AS n FROM chart_candles_daily").get() as { n: number }).n).toBe(4);
  });
});

/** SRV-MP2: пустая БД → валидный паспорт с null-блоками; никогда не падает; 0 записей. */
describe("macro M5 SRV-MP2: captureMacroPassport degradation", () => {
  it("returns a valid null-block passport on an empty database", () => {
    applyChartSchema(db);
    applyPortfolioSchema(db);
    const passport = captureMacroPassport(db, "2026-12-24T10:00:00.000Z");
    expect(passport.version).toBe(MACRO_PASSPORT_VERSION); // v2 с Этапа R4A
    expect(passport.capturedAt).toBe("2026-12-24T10:00:00.000Z");
    expect(passport.stress).toBeNull();
    expect(passport.rotation).toBeNull();
    expect(passport.valuation).toBeNull();
    expect(passport.breadth).toBeNull();
    expect(synRowCount(db)).toBe(0);
  });

  /** P1-2: ширина рынка читается по тикерам `SECID.TQBR` (как в хранении), не bare. */
  it("builds a non-null breadth block from SECID.TQBR series", () => {
    applyChartSchema(db);
    applyPortfolioSchema(db);
    const ins = db.prepare(
      "INSERT INTO chart_candles_daily (ticker, source, trade_date, open, high, low, close)"
      + " VALUES (?, 'test', ?, ?, ?, ?, ?)",
    );
    for (let day = 1; day <= 60; day += 1) {
      const date = `2026-10-${String(day).padStart(2, "0")}`;
      const close = 100 + day;
      ins.run("SBER.TQBR", date, close, close, close, close);
      ins.run("VTBR.TQBR", date, close, close, close, close);
      ins.run("LKOH.TQBR", date, close, close, close, close);
      ins.run("IMOEX", date, close, close, close, close);
    }
    const passport = captureMacroPassport(db, "2026-12-24T10:00:00.000Z");
    expect(passport.breadth).not.toBeNull();
    expect(passport.breadth?.loadedTickers).toBeGreaterThan(0);
    expect(synRowCount(db)).toBe(0);
  });

  /** MA7 (P1 #3 + P2 #5): спокойные оси → score 0 "(0/5)"; 1300 баров → всё 5Y-окно ERP. */
  it("calm axes → stress.score 0 (0/5); 1300 bars use the full 5Y ERP window", () => {
    applyChartSchema(db);
    applyPortfolioSchema(db);
    const ins = db.prepare(
      "INSERT INTO chart_candles_daily (ticker, source, trade_date, open, high, low, close)"
      + " VALUES (?, 'test', ?, ?, ?, ?, ?)",
    );
    const startMs = Date.UTC(2022, 6, 1);
    const N = 1300;
    // Двухступенчатая 12M-доходность MCFTR: ERP 5 % при j<300, далее 10 % (j —
    // индекс ERP-точки). Перцентиль последней ERP: полное окно 1048 т. → 64 % = "high";
    // 800-дневный хвост (548 т., все 10 %) → 50 % = "normal" — ловит откат на 800.
    const mcftr: DailyCandle[] = [];
    for (let i = 0; i < N; i += 1) {
      const date = new Date(startMs + i * 86_400_000).toISOString().slice(0, 10);
      const ratio = i < 252 ? 1 : i < 552 ? 1.2 : 1.25;
      const prev = i < 252 ? 100 : mcftr[i - 252]!.close;
      const close = prev * ratio;
      mcftr.push({ date, open: close, high: close, low: close, close });
    }
    for (let day = 0; day < N; day += 1) {
      const row = mcftr[day]!;
      const base = 100 + (day % 30);
      ins.run("cb.f", row.date, base, base, base, base);
      ins.run("USDRUB.CBR", row.date, base / 10, base / 10, base / 10, base / 10);
      ins.run("xauusd", row.date, base / 2, base / 2, base / 2, base / 2);
      ins.run("IMOEX", row.date, 100, 100, 100, 100);
      ins.run("MCFTR", row.date, row.close, row.close, row.close, row.close);
      ins.run("RU05Y", row.date, 15.0, 15.0, 15.0, 15.0);
      if (day < 60) {
        ins.run("RU02Y", row.date, 13.5, 13.5, 13.5, 13.5);
        ins.run("RU10Y", row.date, 14.2, 14.2, 14.2, 14.2);
        ins.run("RU01Y", row.date, 14.4, 14.4, 14.4, 14.4);
        ins.run("KEYRATE", row.date, 14.0, 14.0, 14.0, 14.0);
        ins.run("RUSFAR", row.date, 14.1, 14.1, 14.1, 14.1);
      }
    }
    const passport = captureMacroPassport(db, "2026-12-24T10:00:00.000Z");
    expect(passport.stress).not.toBeNull();
    expect(passport.stress?.score).toBe(0);
    expect(passport.stress?.level).not.toBe("na");
    expect(passport.stress?.zcycSlope10y2yPp).toBe(0.7);
    expect(formatMacroPassportSummary(passport)).toContain("(0/5)");
    // 5Y-окно ERP: > 1000 валидных точек; паспорт совпадает с полным пересчётом.
    const imoexFull = mcftr.map((p) => ({ date: p.date, open: 100, high: 100, low: 100, close: 100 }));
    const ru05yFull = mcftr.map((p) => ({ date: p.date, open: 15, high: 15, low: 15, close: 15 }));
    const rusfarFull = mcftr.map((p) => ({ date: p.date, open: 16.5, high: 16.5, low: 16.5, close: 16.5 }));
    const reference = computeErpSnapshot(mcftr, imoexFull, ru05yFull, rusfarFull);
    expect(reference.sampleCount).toBeGreaterThan(1000);
    expect(passport.valuation).not.toBeNull();
    // Жёсткая проверка окна по паспорту: "high" достижим только на полном 5Y-окне.
    expect(passport.valuation?.erpRegime).toBe("high");
    expect(passport.valuation?.erpSpread5yPp).toBe(Number(reference.erpOfz5yPct!.toFixed(2)));
    expect(passport.valuation?.dividendYield12mPct).toBe(reference.divYield12mPct === null ? null : Number(reference.divYield12mPct.toFixed(2)));
    expect(synRowCount(db)).toBe(0);
  });
});

/** SRV-FC1: еженедельная идемпотентность POST-фиксации рыночного ориентира. */
describe("macro M5 SRV-FC1: captureMarketImpliedForecast", () => {
  it("creates once with source market_implied, then refuses within the week", () => {
    applyChartSchema(db);
    db.exec(FORECAST_BOOK_DDL);
    insertCandle(db, "RU01Y", "2026-12-24", 15.2);
    insertCandle(db, "KEYRATE", "2026-12-24", 16.0);
    const first = captureMarketImpliedForecast(db, "2026-12-24T12:00:00.000Z");
    expect(first.created).toBe(true);
    expect(first.forecast?.source).toBe("market_implied");
    expect(first.forecast?.metric).toBe("key_rate");
    expect(first.forecast?.predicted_value).toBe(15);
    expect(first.forecast?.target_date).toBe("2027-12-24");
    expect(first.forecast?.probability).toBeNull();
    const second = captureMarketImpliedForecast(db, "2026-12-27T12:00:00.000Z");
    expect(second.created).toBe(false);
    expect(second.reason).toBe("cadence_or_duplicate");
    const third = captureMarketImpliedForecast(db, "2027-01-02T12:00:00.000Z");
    expect(third.created).toBe(false);
    expect(third.reason).toBe("cadence_or_duplicate");
    expect((db.prepare("SELECT COUNT(*) AS n FROM forecasts").get() as { n: number }).n).toBe(1);
  });
});

/** SRV-FC2: GET /api/fc/score/by-source — no-store и валидная сводка. */
describe("macro M5 SRV-FC2: GET /api/fc/score/by-source", () => {
  it("returns per-source summary with Cache-Control no-store", async () => {
    db.exec(FORECAST_BOOK_DDL);
    db.prepare(
      "INSERT INTO forecasts (metric, source, author, target_date, predicted_value, made_at, horizon_days)"
      + " VALUES ('key_rate', 'market_implied', 'cbr-zcyc:ru01y', '2026-01-01', 15, '2025-01-01T00:00:00.000Z', 365)",
    ).run();
    db.prepare("INSERT INTO observations (metric, as_of_date, value, source) VALUES ('key_rate', '2026-01-01', 16, 'cbr')").run();

    const app = express();
    registerForecastRoutes(app);
    const resp = await getJson(app, "/api/fc/score/by-source");
    expect(resp.status).toBe(200);
    expect(resp.headers.get("cache-control")).toBe("no-store");
    const sources = resp.body.sources as Array<{ source: string; evaluatedCount: number; mae: number | null }>;
    expect(resp.body.totalEvaluated).toBe(1);
    expect(sources.length).toBe(1);
    expect(sources[0]?.source).toBe("market_implied");
    expect(sources[0]?.evaluatedCount).toBe(1);
    expect(sources[0]?.mae).toBe(1);
  });
});
