/**
 * @fileoverview Тесты Этапа R4A (RM-T26..T28): парсер истории MOEX ISS,
 * инкрементальная синхронизация rmli_iss_daily (TD-49 = 0), POST /api/rmli/
 * sync-iss 401/200, закрытие TD-73 (спред в п.п.) и TD-75 (инвариант carry),
 * captureMacroPassport v2.
 */

import Database from "better-sqlite3";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { ensureCbrFxHistorySchema } from "../cbr-fx-history";
import { writeDailyCandles } from "../chart-store";
import { registerRmliRoutes } from "../rmli-routes";
import { applyRmliSchema } from "../rmli-schema";
import { parseIssHistoryColumn, refreshRmliIssSeries, type RmliIssSyncOptions } from "../rmli-iss-sync";
import { buildRawFactorMap, buildMasterAxis, buildTargetInputs } from "../rmli-dataset";
import { computeForwardExcessTargets } from "../../src/shared/rmli-targets";
import { computeRmliBaselines } from "../rmli-snapshot";
import { captureMacroPassport } from "../macro-passport";
import type { DailyCandle } from "../../src/shared/candles-aggregate";
const TOKEN = "test-data-token";
const AUTH = { Authorization: `Bearer ${TOKEN}` };
function makeSeries(startIso: string, count: number, value: number): DailyCandle[] {
  const base = Date.parse(`${startIso}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(base + i * 86_400_000).toISOString().slice(0, 10);
    return { date, open: value, high: value, low: value, close: value };
  });
}
const CANDLE_TICKERS: Record<string, number> = {
  MCFTR: 7000, IMOEX: 2600, "CNYRUB.CETS": 11.5, RUSFAR: 16.6, RGBITR: 640, "cbr:gold": 8000,
  MOEXOG: 8000, MOEXMM: 2000, MOEXFN: 4000, MOEXEU: 2000, MOEXCN: 8000,
};
const MARKET_HISTORY_SERIES: Record<string, number> = {
  RUSFARIND: 1000, RUGBITR3Y: 620, RUCBTRAA3YNS: 650,
};
function seedAll(db: Database.Database): void {
  const dates = makeSeries("2026-06-01", 30, 0).map((c) => c.date);
  db.exec(`CREATE TABLE IF NOT EXISTS market_history_daily (
    series_id TEXT NOT NULL, trade_date TEXT NOT NULL, close REAL NOT NULL,
    source TEXT NOT NULL, fetched_at TEXT NOT NULL, PRIMARY KEY (series_id, trade_date))`);
  const insertHist = db.prepare(
    "INSERT OR REPLACE INTO market_history_daily (series_id, trade_date, close, source, fetched_at) VALUES (?, ?, ?, 'test_seed', '2026-06-30')",
  );
  for (const [seriesId, value] of Object.entries(MARKET_HISTORY_SERIES)) {
    for (const date of dates) insertHist.run(seriesId, date, value);
  }
  for (const [ticker, value] of Object.entries(CANDLE_TICKERS)) {
    writeDailyCandles(db, ticker, "test_seed", makeSeries("2026-06-01", 30, value));
  }
}
function seedIss(db: Database.Database, seriesId: string, dates: readonly string[], value: number): void {
  const insert = db.prepare(
    "INSERT OR REPLACE INTO rmli_iss_daily (series_id, trade_date, value, source, fetched_at) VALUES (?, ?, ?, 'test_seed', '2026-06-30')",
  );
  for (const date of dates) insert.run(seriesId, date, value);
}

const ISS_COLUMNS = ["BOARDID", "TRADEDATE", "CLOSE", "YIELD"];
/** Мок ISS-истории в реальном формате { history: {...} }: < 100 точек — 1 страница. */
function mockFetcher(payloads: Record<string, unknown>): RmliIssSyncOptions["fetcher"] {
  return (async () => ({
    ok: true, status: 200,
    json: async () => ({ history: payloads }),
  })) as unknown as NonNullable<RmliIssSyncOptions["fetcher"]>;
}

/** Мок с записью URL и опциональным сбоем ряда (id входит в URL пути). */
function recordingFetcher(
  payloads: Record<string, unknown>,
  urls: string[],
  failingId?: string,
): RmliIssSyncOptions["fetcher"] {
  return (async (url: string) => {
    urls.push(url);
    const fail = failingId !== undefined && url.includes(failingId);
    return {
      ok: !fail, status: fail ? 500 : 200,
      json: async () => ({ history: payloads }),
    };
  }) as unknown as NonNullable<RmliIssSyncOptions["fetcher"]>;
}

describe("RM-T26: парсер ISS, инкрементальная синхронизация, POST sync-iss", () => {
  it("parseIssHistoryColumn читает CLOSE и YIELD, фильтрует null/NaN/<=0", () => {
    const raw = {
      columns: ISS_COLUMNS,
      data: [
        ["IDX", "2026-06-01", 7.3, 18.5],
        ["IDX", "2026-06-02", null, 15.2],
        ["IDX", "2026-06-03", Number.NaN, Number.NaN],
        ["IDX", "2026-06-04", -1, 0],
        ["IDX", "bad-date", 5, 5],
        ["IDX", "2026-06-05", 0.0, 6.1],
      ],
    };
    expect(parseIssHistoryColumn(raw, "CLOSE")).toEqual([
      { date: "2026-06-01", value: 7.3 },
    ]);
    // RUSFARCNY (репо-ставка): допуск [-5..100] при allowNonPositive (включая 0).
    expect(parseIssHistoryColumn(raw, "CLOSE", true)).toEqual([
      { date: "2026-06-01", value: 7.3 },
      { date: "2026-06-04", value: -1 },
      { date: "2026-06-05", value: 0.0 },
    ]);
    expect(parseIssHistoryColumn(raw, "YIELD")).toEqual([
      { date: "2026-06-01", value: 18.5 },
      { date: "2026-06-02", value: 15.2 },
      { date: "2026-06-05", value: 6.1 },
    ]);
    // Живой ISS оборачивает таблицу в { history: {...} } — парсер читает оба формата.
    expect(parseIssHistoryColumn({ history: { columns: ISS_COLUMNS, data: [["IDX", "2026-06-01", 9.9, null]] } }, "CLOSE"))
      .toEqual([{ date: "2026-06-01", value: 9.9 }]);
    expect(parseIssHistoryColumn(null, "CLOSE")).toEqual([]);
  });
  it("refreshRmliIssSeries пишет rmli_iss_daily, URL содержит from=, повтор инкрементален, TD-49 = 0", async () => {
    const db = new Database(":memory:");
    applyRmliSchema(db);
    const data = [
      ["IDX", "2026-06-01", 7.3, null],
      ["IDX", "2026-06-02", 7.4, null],
    ];
    const urls: string[] = [];
    const fetcher = recordingFetcher({ columns: ISS_COLUMNS, data }, urls);
    const first = await refreshRmliIssSeries(db, { fetcher });
    expect(first.failed).toEqual([]);
    expect(first.synced.RUSFARCNY).toBe(2);
    // P0-фикс: живой ISS читается из { history }; P1-фикс: from= на каждый запрос.
    // P1-runtime: схема http://, как во всех остальных ISS-модулях (https обрывается на TLS).
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((u) => u.startsWith("http://iss.moex.com/iss/history/"))).toBe(true);
    expect(urls.every((u) => u.includes("from=2018-01-01"))).toBe(true);
    const second = await refreshRmliIssSeries(db, { fetcher });
    expect(second.synced.RUSFARCNY).toBe(0);
    expect(urls.some((u) => u.includes("from=2026-06-03"))).toBe(true);
    // CLOSE-колонку парсят 3 ряда (RUSFARCNY/RVI/IMOEXF) × 2 точки; YIELD-ряды пусты.
    const count = db.prepare("SELECT COUNT(*) AS n FROM rmli_iss_daily").get() as { n: number };
    expect(count.n).toBe(6);
    for (const table of ["chart_candles_daily", "market_history_daily"]) {
      const exists = db.prepare(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name=?",
      ).get(table) as { n: number };
      expect(exists.n).toBe(0);
    }
    db.close();
  });

  it("per-series догрузка: упавший тикер добирается, успешный инкрементален", async () => {
    const db = new Database(":memory:");
    applyRmliSchema(db);
    const data = [["IDX", "2026-06-01", 7.3, null], ["IDX", "2026-06-02", 7.4, null]];
    const urls: string[] = [];
    // Запуск 1: RUSFARCNY (HTTP 500) падает, RVI пишет 2 точки.
    const firstFetcher = recordingFetcher({ columns: ISS_COLUMNS, data }, urls, "RUSFARCNY");
    const first = await refreshRmliIssSeries(db, { fetcher: firstFetcher });
    expect(first.synced.RVI).toBe(2);
    expect(first.failed).toEqual(["RUSFARCNY"]);
    // Запуск 2: RUSFARCNY добирается с HISTORY_START (его таблица пуста), RVI — 0 новых.
    const secondUrls: string[] = [];
    const secondFetcher = recordingFetcher({ columns: ISS_COLUMNS, data }, secondUrls);
    const second = await refreshRmliIssSeries(db, { fetcher: secondFetcher });
    expect(second.failed).toEqual([]);
    expect(second.synced.RUSFARCNY).toBe(2);
    expect(second.synced.RVI).toBe(0);
    // RVI продолжает с MAX(trade_date)+1 = 2026-06-03, RUSFARCNY — с HISTORY_START.
    expect(secondUrls.filter((u) => u.includes("RUSFARCNY")).every((u) => u.includes("from=2018-01-01"))).toBe(true);
    expect(secondUrls.filter((u) => u.includes("RVI")).every((u) => u.includes("from=2026-06-03"))).toBe(true);
    db.close();
  });
});
describe("RM-T26b/T27/T28: HTTP 401/200, TD-73 спред, TD-75 carry, MacroPassport v2", () => {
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
    registerRmliRoutes(app, db, {
      fetcher: mockFetcher({ columns: ISS_COLUMNS, data: [["IDX", "2026-06-01", 7.3, null]] }),
    });
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    delete process.env.DATA_TOKEN;
    server.close();
    db.close();
  });
  it("POST /api/rmli/sync-iss: без токена 401, с токеном 200 no-store", async () => {
    const forbidden = await fetch(`${baseUrl}/api/rmli/sync-iss`, { method: "POST" });
    expect(forbidden.status).toBe(401);
    const ok = await fetch(`${baseUrl}/api/rmli/sync-iss`, {
      method: "POST", headers: { ...AUTH, "Content-Type": "application/json" }, body: "{}",
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    const body = (await ok.json()) as { synced: Record<string, number>; failed: string[] };
    expect(body.failed).toEqual([]);
  });

  it("TD-73: corp_gspread = YIELD(RUCBTRAA3YNS) − YIELD(RUGBITR3Y) = 18.5 − 15.2 = 3.3", () => {
    const dates = makeSeries("2026-06-01", 30, 0).map((c) => c.date);
    seedIss(db, "YIELD:RUCBTRAA3YNS", dates, 18.5);
    seedIss(db, "YIELD:RUGBITR3Y", dates, 15.2);
    const axis = buildMasterAxis(db);
    const raw = buildRawFactorMap(db, axis);
    const spread = raw.corp_gspread.at(-1);
    expect(spread).not.toBeNull();
    expect(spread as number).toBeCloseTo(3.3, 9);
  });

  it("TD-75: cnyCarryIndex из RUSFARCNY; log(R(t+h)/R(t)) === targets.cny_rub[t] (1e-9)", () => {
    const dates = makeSeries("2026-06-01", 30, 0).map((c) => c.date);
    seedIss(db, "RUSFARCNY", dates, 7.3);
    const axis = buildMasterAxis(db);
    const input = buildTargetInputs(db, axis);
    expect(input.cnyCarryIndex).toBeDefined();
    const h = 21 as const;
    const targets = computeForwardExcessTargets(input, h).targets;
    const baselines = computeRmliBaselines(db);
    let checked = 0;
    for (let t = axis.length - h - 1; t >= axis.length - h - 4 && t >= 0; t -= 1) {
      const num = (arr: ReadonlyArray<number | null>, i: number): number | null => arr[i] ?? null;
      const carryA = num(input.cnyCarryIndex!, t);
      const carryB = num(input.cnyCarryIndex!, t + h);
      const a = num(input.cnyRub, t);
      const b = num(input.cnyRub, t + h);
      const cashA = num(input.cashTr, t);
      const cashB = num(input.cashTr, t + h);
      const target = num(targets.cny_rub!, t);
      if ([carryA, carryB, a, b, cashA, cashB, target].some((v) => v === null)) continue;
      const rA = ((a as number) * ((carryA as number) / 100)) / (cashA as number);
      const rB = ((b as number) * ((carryB as number) / 100)) / (cashB as number);
      expect(Math.log(rB / rA)).toBeCloseTo(target as number, 9);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
    const lastOf = (arr: ReadonlyArray<number | null>): number => arr[arr.length - 1] as number;
    const expected = (lastOf(input.cnyRub) * (lastOf(input.cnyCarryIndex!) / 100)) / lastOf(input.cashTr);
    expect(baselines.baselines.cny_rub).toBeCloseTo(expected, 9);
  });

  it("RM-T28: captureMacroPassport → version 2, rmli-блок, 0 HTTP", () => {
    const spy = vi.fn();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = spy as unknown as typeof fetch;
    try {
      const passport = captureMacroPassport(db, "2026-06-30T10:00:00Z");
      expect(passport.version).toBe(2);
      if (passport.rmli !== null) {
        expect(typeof passport.rmli.regimeLabelRu).toBe("string");
        expect(Object.keys(passport.rmli.horizon63Status).length).toBeGreaterThan(0);
      }
      expect(spy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
