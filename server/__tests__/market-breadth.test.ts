import express from "express";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { MOEX_CROSS_SECTION_UNIVERSE } from "../../src/shared/chart-cross-section-universe";
import type { MarketBreadthSnapshot } from "../../src/shared/market-breadth";
import { applyChartSchema } from "../chart-schema";
import { writeDailyCandles, writeFeedMeta } from "../chart-store";
import {
  MAX_CONCURRENT_WARM,
  registerMarketBreadthRoute,
  resetBreadthWarmupForTest,
  type BreadthLoader,
} from "../market-breadth";

const SEEDED = 12;
const DAYS = 260;
const TOTAL_TICKERS = MOEX_CROSS_SECTION_UNIVERSE.length;
const WARM_QUEUE = TOTAL_TICKERS + 1; // IMOEX + корзина

function makeSeries(startIso: string, count: number, valueFn: (i: number) => number) {
  const base = Date.parse(`${startIso}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(base + i * 86_400_000).toISOString().slice(0, 10);
    const v = valueFn(i);
    return { date, open: v, high: v, low: v, close: v };
  });
}

function seedFresh(db: Database.Database, ticker: string, points: ReturnType<typeof makeSeries>): void {
  writeDailyCandles(db, ticker, "test_seed", points);
  writeFeedMeta(db, ticker, "test_seed", points.at(-1)?.date ?? null, "ok", new Date().toISOString(), true);
}

function seedWarmed(db: Database.Database, papers: number): void {
  seedFresh(db, "IMOEX", makeSeries("2026-01-01", DAYS, (i) => 2800 + i * 2));
  for (let k = 0; k < papers; k += 1) {
    const growing = k < Math.ceil(papers / 2);
    seedFresh(
      db,
      `${MOEX_CROSS_SECTION_UNIVERSE[k]!.secid}.TQBR`,
      makeSeries("2026-01-01", DAYS, (i) => (growing ? 100 + i : 400 - i)),
    );
  }
}

function makeMetaStale(db: Database.Database, tickers: string[]): void {
  const staleIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  for (const ticker of tickers) {
    writeFeedMeta(db, ticker, "test_seed", "2026-09-16", "ok", staleIso, true);
  }
}

/** Мок-загрузчик: без сети, считает параллелизм пачек и видит переданные options. */
function makeLoader(calls: string[], seenOpts: Array<{ refresh?: boolean }> = []) {
  let active = 0;
  let max = 0;
  const loader: BreadthLoader = async (_db, _ticker, opts) => {
    calls.push("x");
    seenOpts.push(opts);
    active += 1;
    max = Math.max(max, active);
    await new Promise((r) => setTimeout(r, 5));
    active -= 1;
    return {
      points: [], cached: false, stale: true, revalidating: false,
      source: "test", lagDays: 0, lastFetchedAt: null, seriesKind: "line", unit: "", splitAdjustments: [],
    };
  };
  return { loader, maxActive: () => max };
}

describe("GET /api/market/breadth (MB1–MB5)", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    await resetBreadthWarmupForTest();
    db = new Database(":memory:");
    applyChartSchema(db);
  });

  afterEach(() => {
    server.close();
    db.close();
  });

  function boot(routeOptions: Parameters<typeof registerMarketBreadthRoute>[2] = {}): void {
    const app = express();
    app.use(express.json());
    registerMarketBreadthRoute(app, db, routeOptions);
    server = app.listen(0);
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  }

  it("MB1: пустая БД — мгновенный 200 без сети, loadedTickers = 0, warming = true", async () => {
    const { loader, maxActive } = makeLoader([]);
    boot({ loader, stepDelayMs: 0 });
    const t0 = Date.now();
    const res = await fetch(`${baseUrl}/api/market/breadth`);
    expect(res.status).toBe(200);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as MarketBreadthSnapshot;
    expect(body.loadedTickers).toBe(0);
    expect(body.totalTickers).toBe(25);
    expect(body.warming).toBe(true);
    expect(body.latest).toBeNull();
    for (let i = 0; i < 200 && maxActive() === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(maxActive()).toBeLessThanOrEqual(MAX_CONCURRENT_WARM);
  });

  it("MB2: прогретая БД — 200, no-store, latest + history ≤ 252, TD-49 = 0", async () => {
    seedWarmed(db, SEEDED);
    const { loader, maxActive } = makeLoader([]);
    boot({ loader, stepDelayMs: 0 });
    const res = await fetch(`${baseUrl}/api/market/breadth`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as MarketBreadthSnapshot;
    // 12 из 25 бумаг засеяно — остальные 13 догружаются ограниченным фоновым прогревом
    expect(body.warming).toBe(true);
    expect(body.loadedTickers).toBe(SEEDED);
    expect(body.totalTickers).toBe(25);
    expect(body.history.length).toBeLessThanOrEqual(252);
    expect(body.latest).not.toBeNull();
    expect(typeof body.latest!.date).toBe("string");
    expect(body.latest!.pctAboveSma50).not.toBeNull();
    const count = db
      .prepare("SELECT COUNT(*) AS n FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'")
      .get() as { n: number };
    expect(count.n).toBe(0);
    expect(maxActive()).toBeLessThanOrEqual(MAX_CONCURRENT_WARM);
  });

  it("MB3: ограниченный прогрев — вся очередь 26, maxActive <= 2, refresh доходит до загрузчика", async () => {
    const calls: string[] = [];
    const seenOpts: Array<{ refresh?: boolean }> = [];
    const { loader, maxActive } = makeLoader(calls, seenOpts);
    const { loadMarketBreadthSnapshot } = await import("../market-breadth.js");
    const result = loadMarketBreadthSnapshot(db, { triggerWarmup: true, loader, stepDelayMs: 0, refresh: true });
    expect(result.warming).toBe(true);
    for (let i = 0; i < 300 && calls.length < WARM_QUEUE; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(calls.length).toBe(WARM_QUEUE);
    expect(maxActive()).toBeLessThanOrEqual(MAX_CONCURRENT_WARM);
    // P1-3: явный refresh=true передаётся в loader, а не глушится как {}
    expect(seenOpts.length).toBe(WARM_QUEUE);
    expect(seenOpts.every((o) => o.refresh === true)).toBe(true);
  });

  it("MB4: прогрев включает IMOEX — после догрузки warming=false и latest рассчитан", async () => {
    const { loadMarketBreadthSnapshot } = await import("../market-breadth.js");
    const loader: BreadthLoader = async (d, ticker) => {
      seedFresh(d, ticker, makeSeries("2026-01-01", DAYS, () => 100));
      return {
        points: [], cached: false, stale: false, revalidating: false,
        source: "test", lagDays: 0, lastFetchedAt: null, seriesKind: "line", unit: "", splitAdjustments: [],
      };
    };
    const first = loadMarketBreadthSnapshot(db, { triggerWarmup: true, loader, stepDelayMs: 0 });
    expect(first.warming).toBe(true);
    await resetBreadthWarmupForTest();
    const second = loadMarketBreadthSnapshot(db, { triggerWarmup: false });
    expect(second.warming).toBe(false);
    expect(second.latest).not.toBeNull();
    expect(second.loadedTickers).toBe(TOTAL_TICKERS);
    expect(second.latest!.status).not.toBe("insufficient");
  });

  it("MB5: устаревший полный кэш участвует в расчёте (не insufficient), warming=true", async () => {
    seedWarmed(db, TOTAL_TICKERS);
    makeMetaStale(db, ["IMOEX", ...MOEX_CROSS_SECTION_UNIVERSE.map((e) => `${e.secid}.TQBR`)]);
    const { loadMarketBreadthSnapshot } = await import("../market-breadth.js");
    const snap = loadMarketBreadthSnapshot(db, { triggerWarmup: false });
    expect(snap.warming).toBe(true);
    expect(snap.loadedTickers).toBe(TOTAL_TICKERS);
    expect(snap.latest).not.toBeNull();
    expect(snap.latest!.status).not.toBe("insufficient");
    expect(snap.latest!.pctAboveSma50).not.toBeNull();
  });
});
