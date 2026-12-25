/**
 * @fileoverview API-M1: GET /api/market/macro-regime-series (Этап M4) — 200,
 * no-store, валидный ряд points + survivorshipBiasNote, 0 сетевых вызовов,
 * TD-49 = 0 (ничего не пишется в SQLite).
 */

import { vi } from "vitest";
import express from "express";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { MOEX_CROSS_SECTION_UNIVERSE } from "../../src/shared/chart-cross-section-universe";
import type { MacroRegimeSeriesResponse } from "../../src/shared/macro-regime-series";
import { applyChartSchema } from "../chart-schema";
import { writeDailyCandles, writeFeedMeta } from "../chart-store";
import { registerMarketMacroRegimeRoute } from "../market-macro-regime";

const DAYS = 300;
const SEEDED = 12;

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

describe("API-M1: GET /api/market/macro-regime-series", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;
  let externalCalls = 0;

  beforeEach(() => {
    db = new Database(":memory:");
    applyChartSchema(db);
    // P2-7: доказательство «0 сетевых вызовов»: fetch пропускает только 127.0.0.1
    // (локальный express теста), любой другой хост = ошибка и счётчик.
    const realFetch = globalThis.fetch.bind(globalThis);
    externalCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url).hostname === "127.0.0.1") return realFetch(input, init);
      externalCalls += 1;
      throw new Error(`network call attempted: ${url}`);
    }) as typeof fetch);
    const app = express();
    registerMarketMacroRegimeRoute(app, db);
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    server.close();
    db.close();
  });

  it("пустая БД — мгновенный 200 без сети, points=[], survivorshipBiasNote, TD-49 = 0", async () => {
    const t0 = Date.now();
    const res = await fetch(`${baseUrl}/api/market/macro-regime-series`);
    expect(res.status).toBe(200);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as MacroRegimeSeriesResponse;
    expect(Array.isArray(body.points)).toBe(true);
    expect(body.points.length).toBe(0);
    expect(body.totalBreadthTickers).toBe(25);
    expect(body.breadthLoadedTickers).toBe(0);
    expect(body.survivorshipBiasNote).toContain("survivorship bias");
    const count = db.prepare("SELECT COUNT(*) AS n FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'").get() as { n: number };
    expect(count.n).toBe(0);
    expect(externalCalls).toBe(0);
  });

  it("прогретая БД — ряд точек по оси IMOEX, breadthLoadedTickers, TD-49 = 0", async () => {
    seedFresh(db, "IMOEX", makeSeries("2026-01-01", DAYS, (i) => 2800 + i * 2));
    seedFresh(db, "KEYRATE", makeSeries("2026-01-01", DAYS, () => 16));
    seedFresh(db, "RU02Y", makeSeries("2026-01-01", DAYS, () => 12));
    seedFresh(db, "RU10Y", makeSeries("2026-01-01", DAYS, () => 13));
    seedFresh(db, "RUSFAR", makeSeries("2026-01-01", DAYS, () => 16));
    seedFresh(db, "cb.f", makeSeries("2026-01-01", DAYS, () => 70));
    seedFresh(db, "USDRUB.CBR", makeSeries("2026-01-01", DAYS, () => 90));
    for (let k = 0; k < SEEDED; k += 1) {
      const secid = MOEX_CROSS_SECTION_UNIVERSE[k]!.secid;
      seedFresh(db, `${secid}.TQBR`, makeSeries("2026-01-01", DAYS, (i) => 100 + i));
    }
    const res = await fetch(`${baseUrl}/api/market/macro-regime-series`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as MacroRegimeSeriesResponse;
    // P1-4: ось ряда — ПОЛНАЯ история IMOEX из тестовой БД (DAYS = 300 > 252).
    expect(body.points.length).toBe(DAYS);
    expect(body.asOf).toBe(body.points.at(-1)?.date);
    expect(externalCalls).toBe(0);
    expect(body.breadthLoadedTickers).toBe(SEEDED);
    expect(body.totalBreadthTickers).toBe(25);
    for (const point of body.points) {
      expect(["calm", "elevated", "acute_stress"]).toContain(point.regime);
      expect(point.activeFlagsCount).toBe(
        Number(point.flags.zcycInverted) + Number(point.flags.liquidityStress)
          + Number(point.flags.brentRubShock) + Number(point.flags.breadthCollapse),
      );
    }
    expect(body.survivorshipBiasNote.length).toBeGreaterThan(0);
    const count = db.prepare("SELECT COUNT(*) AS n FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'").get() as { n: number };
    expect(count.n).toBe(0);
  });
});
