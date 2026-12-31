/** Golden R4.2 (RM-T35, RM-T37..T40): ISS rawCount, RUSFARCNY 300, erp_proxy/brent_rub,
 * каузальная климатология BSS, ?refresh=1. :memory: SQLite, 0 сети. */

import Database from "better-sqlite3";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { ensureCbrFxHistorySchema } from "../cbr-fx-history";
import { writeDailyCandles } from "../chart-store";
import { registerRmliRoutes } from "../rmli-routes";
import { applyRmliSchema } from "../rmli-schema";
import { parseIssHistoryPage, refreshRmliIssSeries, type RmliIssSyncOptions } from "../rmli-iss-sync";
import { buildRmliExtendedColumns, erpProxy } from "../rmli-extended";
import { annotateCausal, type RmliOosPoint } from "../../src/shared/rmli-calibration";
import { RMLI_EXTENDED_SPECS } from "../../src/shared/rmli-incremental";

const ISS_COLUMNS = ["BOARDID", "TRADEDATE", "CLOSE", "YIELD"];
const PAGE_SIZE = 100;
const AXIS_START = "2024-01-01";
const ERPAXIS_N = 400; // 400 − 252 = 148 ≥ ROBUST_Z_MIN_OBS (126)
const axisDates = (count: number): string[] =>
  Array.from({ length: count }, (_, i) => new Date(Date.parse(`${AXIS_START}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
const issRows = (dates: readonly string[], values: readonly (number | null)[]): unknown[] =>
  dates.map((date, i) => ["IDX", date, values[i] ?? null, values[i] ?? null]);

function createMarketHistory(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS market_history_daily (
    series_id TEXT NOT NULL, trade_date TEXT NOT NULL, close REAL NOT NULL,
    source TEXT NOT NULL, fetched_at TEXT NOT NULL, PRIMARY KEY (series_id, trade_date))`);
}

type TestFetcher = NonNullable<RmliIssSyncOptions["fetcher"]>;
/** Фейковый ISS: handler по подстроке пути, start читается из URL. */
function pagedFetcher(handlers: Record<string, (start: number) => unknown>): { fetcher: TestFetcher; urls: string[] } {
  const urls: string[] = [];
  const fetcher = (async (url: string) => {
    urls.push(url);
    const start = Number(new URL(url).searchParams.get("start") ?? "0");
    const key = Object.keys(handlers).find((k) => url.includes(k));
    const payload = key === undefined ? { columns: ISS_COLUMNS, data: [] } : handlers[key]!(start);
    return { ok: true, status: 200, json: async () => ({ history: payload }) };
  }) as unknown as TestFetcher;
  return { fetcher, urls };
}

describe("RM-T35: пагинация ISS по rawCount и лимит RUSFARCNY 300", () => {
  it("parseIssHistoryPage возвращает rawCount до фильтрации; обёртка совместима", () => {
    const raw = { columns: ISS_COLUMNS, data: [["IDX", "2026-06-01", 7.3, null], ["IDX", "bad", 999, 999]] };
    const page = parseIssHistoryPage(raw, "YIELD");
    expect(page.points).toEqual([]);
    expect(page.rawCount).toBe(2);
    expect(parseIssHistoryPage({ history: raw }, "CLOSE").points).toEqual([{ date: "2026-06-01", value: 7.3 }]);
  });
  it("(а) страница 100 строк с YIELD=null не обрывает пагинацию: 3 строки дочитаны", async () => {
    const db = new Database(":memory:");
    applyRmliSchema(db);
    const dates = axisDates(PAGE_SIZE + 3);
    const yieldId = "YIELD:RUCBTRAA3YNS";
    const { fetcher, urls } = pagedFetcher({
      RUCBTRAA3YNS: (start) => start === 0
        ? { columns: ISS_COLUMNS, data: issRows(dates.slice(0, PAGE_SIZE), dates.slice(0, PAGE_SIZE).map(() => null)) }
        : { columns: ISS_COLUMNS, data: issRows(dates.slice(PAGE_SIZE), [17.78, 17.78, 17.78]) },
    });
    const result = await refreshRmliIssSeries(db, { fetcher });
    expect(result.failed).toEqual([]);
    expect(result.synced[yieldId]).toBe(3);
    const rows = db.prepare("SELECT trade_date, value FROM rmli_iss_daily WHERE series_id = ? ORDER BY trade_date")
      .all(yieldId) as Array<{ trade_date: string; value: number }>;
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.value === 17.78)).toBe(true);
    expect(urls.filter((u) => u.includes("RUCBTRAA3YNS")).some((u) => u.includes("start=100"))).toBe(true);
    db.close();
  });
  it("(б) пик RUSFARCNY 185.5 принят, 999 отброшен, вторая страница дочитана (101 бар)", async () => {
    const db = new Database(":memory:");
    applyRmliSchema(db);
    const dates = axisDates(PAGE_SIZE + 2);
    const page0Values = dates.slice(0, PAGE_SIZE).map((_, i) => (i === 0 ? 185.5 : i === 1 ? 999 : 5 + (i % 20)));
    const rusfar = "RUSFARCNY";
    const { fetcher } = pagedFetcher({
      [rusfar]: (start) => start === 0
        ? { columns: ISS_COLUMNS, data: issRows(dates.slice(0, PAGE_SIZE), page0Values) }
        : { columns: ISS_COLUMNS, data: issRows(dates.slice(PAGE_SIZE), [1.12, 1.12]) },
    });
    const result = await refreshRmliIssSeries(db, { fetcher });
    expect(result.failed).toEqual([]);
    expect(result.synced[rusfar]).toBe(PAGE_SIZE - 1 + 2);
    const stats = db.prepare("SELECT COUNT(*) AS n, MAX(value) AS maxV FROM rmli_iss_daily WHERE series_id = ?")
      .get(rusfar) as { n: number; maxV: number };
    expect(stats.n).toBe(101);
    expect(stats.maxV).toBe(185.5);
    db.close();
  });
});

describe("RM-T37: erp_proxy в долях и brent_rub = cb.f × USDRUB ЦБ", () => {
  const axis = axisDates(ERPAXIS_N);
  const freshDb = (): Database.Database => {
    const db = new Database(":memory:");
    applyChartSchema(db); ensureCbrFxHistorySchema(db); applyRmliSchema(db); createMarketHistory(db);
    return db;
  };
  function seedMarket(db: Database.Database, ticker: string, base: number, growth: number): void {
    const candles = axis.map((date, i) => {
      const v = i < 252 ? base : base * growth;
      return { date, open: v, high: v, low: v, close: v };
    });
    writeDailyCandles(db, ticker, "test_seed", candles);
  }
  it("erpProxy = ln(1.2) − ln(1.1) − 0.15 ≈ −0.063 (доли, не −14.9); колонка конечна", () => {
    const db = freshDb();
    seedMarket(db, "MCFTR", 7000, 1.2); seedMarket(db, "IMOEX", 2600, 1.1); seedMarket(db, "RU05Y", 15, 1);
    const raw = erpProxy(db, axis);
    const idx = raw.findIndex((v) => v !== null);
    expect(idx).toBeGreaterThan(252);
    expect(raw[idx]!).toBeCloseTo(Math.log(1.2) - Math.log(1.1) - 0.15, 6);
    const erp = buildRmliExtendedColumns(db, axis).find((c) => c.id === "erp_proxy")!;
    expect(erp.values.some((v) => v !== null && Number.isFinite(v))).toBe(true);
    db.close();
  });
  it("brent_rub без SYN:BRENT_RUB: cb.f × USDRUB → конечные Z; TD-49 = 0", () => {
    const db = freshDb();
    const brentCandles = axis.map((date, i) => ({ date, open: 80 + (i % 11), high: 80 + (i % 11), low: 80 + (i % 11), close: 80 + (i % 11) }));
    writeDailyCandles(db, "cb.f", "test_seed", brentCandles);
    const insertFx = db.prepare("INSERT OR REPLACE INTO cbr_fx_history_daily (currency, rate_date, rate, fetched_at) VALUES ('USD', ?, 90, 'test_seed')");
    for (const date of axis) insertFx.run(date);
    const brent = buildRmliExtendedColumns(db, axis).find((c) => c.id === "brent_rub")!;
    expect(brent.values.some((v) => v !== null && Number.isFinite(v))).toBe(true);
    const syn = db.prepare("SELECT COUNT(*) AS n FROM chart_candles_daily WHERE ticker = 'SYN:BRENT_RUB'").get() as { n: number };
    expect(syn.n).toBe(0);
    db.close();
  });
});

describe("RM-T38: строго каузальная климатология BSS (anti-look-ahead)", () => {
  const H = 5;
  const N = 100;
  const pointsOf = (ys: readonly number[]): RmliOosPoint[] => ys.map((y, i) => ({ t: i * 10, yhat: 0, y, residual: null }));
  /** Первые 40 точек y<0; далее 80% y>0 (резкая смена режима). */
  const BASE_Y = Array.from({ length: N }, (_, i) => (i < 40 ? -0.01 : i % 5 === 1 ? -0.01 : 0.02));
  it("на первой точке нового режима pClimatology = прошлой доле (0), не ex-post 0.80", () => {
    const annotated = annotateCausal(pointsOf(BASE_Y), H);
    expect(annotated[40]!.pClimatology).toBe(0);
    expect((annotated[40]!.y as number) > 0).toBe(true);
    expect(annotated[N - 1]!.pClimatology).toBeGreaterThan(0);
    expect(annotated[5]!.pClimatology).toBe(0.5);
  });
  it("изменение исходов будущих точек t > t0 не меняет pClimatology в t0", () => {
    const flipped = BASE_Y.map((y, i) => (i > 40 ? (y > 0 ? -0.02 : 0.02) : y));
    const a = annotateCausal(pointsOf(BASE_Y), H).map((p) => p.pClimatology);
    const b = annotateCausal(pointsOf(flipped), H).map((p) => p.pClimatology);
    expect(b.slice(0, 41)).toEqual(a.slice(0, 41));
  });
});

describe("RM-T39: ?refresh=1 сбрасывает кэш GET /api/rmli/forecast", () => {
  const TOKEN = "test-data-token";
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;
  beforeEach(() => {
    process.env.DATA_TOKEN = TOKEN;
    db = new Database(":memory:");
    applyChartSchema(db); ensureCbrFxHistorySchema(db); applyRmliSchema(db);
    const dates = axisDates(30);
    const candles = dates.map((date) => ({ date, open: 100, high: 100, low: 100, close: 100 }));
    for (const ticker of ["MCFTR", "IMOEX", "RU10Y", "RU02Y", "RU01Y", "KEYRATE", "CNYRUB.CETS", "RUSFAR", "RUGBITR3Y", "RGBITR"]) {
      writeDailyCandles(db, ticker, "test_seed", candles);
    }
    createMarketHistory(db);
    const insert = db.prepare(
      "INSERT OR REPLACE INTO market_history_daily (series_id, trade_date, close, source, fetched_at) VALUES (?, ?, 100, 'test_seed', '2026-06-30')",
    );
    for (const seriesId of ["RUSFARIND", "RUGBITR3Y", "RUCBTRAA3YNS"]) {
      for (const date of dates) insert.run(seriesId, date);
    }
    const app = express();
    app.use(express.json());
    registerRmliRoutes(app, db);
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    delete process.env.DATA_TOKEN;
    server.close();
    db.close();
  });
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  it("два GET без refresh — один generatedAt; ?refresh=1 — новый generatedAt", async () => {
    const first = await (await fetch(`${baseUrl}/api/rmli/forecast`)).json() as { generatedAt: string };
    const second = await (await fetch(`${baseUrl}/api/rmli/forecast`)).json() as { generatedAt: string };
    expect(second.generatedAt).toBe(first.generatedAt);
    await sleep(10);
    const refreshed = await (await fetch(`${baseUrl}/api/rmli/forecast?refresh=1`)).json() as { generatedAt: string };
    expect(refreshed.generatedAt).not.toBe(first.generatedAt);
    const afterRefresh = await (await fetch(`${baseUrl}/api/rmli/forecast`)).json() as { generatedAt: string };
    expect(afterRefresh.generatedAt).toBe(refreshed.generatedAt);
  });
});

describe("RM-T40: каталог R4.2 — derived-кандидатов 7 (вкл. brent_rub)", () => {
  it("bySource('derived') = 7; brent_rub — derived с transform log_ret_21d", () => {
    expect(RMLI_EXTENDED_SPECS.filter((s) => s.source.kind === "derived")).toHaveLength(7);
    const brent = RMLI_EXTENDED_SPECS.find((s) => s.id === "brent_rub")!;
    expect(brent.source).toEqual({ kind: "derived", derivedId: "brent_rub" });
    expect(brent.transform).toBe("log_ret_21d");
  });
});
