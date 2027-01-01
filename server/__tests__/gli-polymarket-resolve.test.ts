/**
 * @fileoverview GLI Этап G4 P2 polish: GL-T30 — notes-first slugOf, TRIM(author)
 * SQL и сквозной HTTP-тест `POST /api/gli/resolve-events { sync: true }`
 * с инъекцией fetcher. 0 живой сети.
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
import { resolveClosedPolymarketEvents, slugOf } from "../polymarket-resolve";
import { BOOK_DDL } from "./gli-snapshot.test-helpers";
import { buildGliBookComparison } from "../gli-snapshot";

const TOKEN = "test-data-token";
const AUTH = { Authorization: `Bearer ${TOKEN}` };
const TARGET_DATE = "2026-12-31";

const today = new Date().toISOString().slice(0, 10);
const dates = Array.from({ length: 420 }, (_, i) =>
  new Date(Date.parse(`${today}T00:00:00Z`) - (419 - i) * 86_400_000).toISOString().slice(0, 10));

interface FetchLog { calls: string[]; body: unknown }

/** Гамма-фетчер с логом URL: возвращает закрытый рынок с исходом 1. */
function loggingFetcher(log: FetchLog) {
  return async (url: string): Promise<Response> => {
    log.calls.push(url);
    return new Response(JSON.stringify([{
      closed: true, outcomePrices: ["1", "0"], slug: new URL(url).searchParams.get("slug"),
    }]), { status: 200 });
  };
}

function seedEvent(db: Database.Database, author: string, notes: string | null): void {
  db.prepare(
    `INSERT INTO forecasts (metric, source, author, target_date, predicted_value, direction, probability, made_at, horizon_days, notes)
     VALUES ('event', 'polymarket', ?, ?, 0.45, null, 0.45, '2026-12-01', 30, ?)`,
  ).run(author, TARGET_DATE, notes);
}

// GL-T30: slugOf — приоритет notes, валидация SLUG_RE.
describe("GL-T30: slugOf notes-first + SLUG_RE", () => {
  it("notes-слаг приоритетнее человекочитаемого author", () => {
    expect(slugOf({ author: "Polymarket: Gold > $4000", target_date: TARGET_DATE,
      notes: "https://polymarket.com/market/will-gold-hit-4000" })).toBe("will-gold-hit-4000");
  });

  it("человекочитаемый author без валидного слага → null (skipped)", () => {
    expect(slugOf({ author: "Polymarket: Gold > $4000", target_date: TARGET_DATE, notes: null })).toBeNull();
    expect(slugOf({ author: "Polymarket: Gold > $4000", target_date: TARGET_DATE, notes: "без ссылки" })).toBeNull();
  });

  it("slug=... в notes и нижнерегистровый author-слаг валидны", () => {
    expect(slugOf({ author: "polymarket:will-gold-hit-4000", target_date: TARGET_DATE, notes: null }))
      .toBe("will-gold-hit-4000");
    expect(slugOf({ author: "Polymarket: Gold > $4000", target_date: TARGET_DATE,
      notes: "смотри slug=will-gold-hit-4000" })).toBe("will-gold-hit-4000");
  });
});

// GL-T30: resolveClosedPolymarketEvents — TRIM(author), notes-first, дедуп в SQL.
describe("GL-T30: resolveClosedPolymarketEvents TRIM/notes", () => {
  let db: Database.Database;
  let log: FetchLog;

  beforeEach(() => {
    db = new Database(":memory:");
    db.exec(BOOK_DDL);
    log = { calls: [], body: null };
  });

  it("TRIM(f.author): ' polymarket:will-gold-trim ' резолвится 1-м вызовом, 2-й — checked 0", async () => {
    seedEventWithTrim(db);
    const first = await resolveClosedPolymarketEvents(db, loggingFetcher(log));
    expect(first).toEqual({ checked: 1, resolved: 1, skipped: 0, errors: [] });
    expect(log.calls).toHaveLength(1);
    expect(log.calls[0]).toContain("slug=will-gold-trim");
    const second = await resolveClosedPolymarketEvents(db, loggingFetcher(log));
    expect(second).toEqual({ checked: 0, resolved: 0, skipped: 0, errors: [] });
    expect(log.calls).toHaveLength(1);
  });

  function seedEventWithTrim(db: Database.Database): void {
    db.prepare(
      `INSERT INTO forecasts (metric, source, author, target_date, predicted_value, direction, probability, made_at, horizon_days, notes)
       VALUES ('event', 'polymarket', ' polymarket:will-gold-trim ', ?, 0.45, null, 0.45, '2026-12-01', 30, null)`,
    ).run(TARGET_DATE);
  }
});

// GL-T30: сквозной HTTP POST { sync: true } с инъекцией fetcher + book-audit.
describe("GL-T30: HTTP resolve-events { sync: true } + book-audit", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;
  let log: FetchLog;

  beforeEach(() => {
    process.env.DATA_TOKEN = TOKEN;
    db = new Database(":memory:");
    applyChartSchema(db);
    applyRmliSchema(db);
    db.exec(BOOK_DDL);
    log = { calls: [], body: null };
    writeDailyCandles(db, "xauusd", "test_seed", dates.map((d, i) => ({
      date: d, open: 3600 - i * 0.05, high: 3601 - i * 0.05, low: 3599 - i * 0.05, close: 3600 - i * 0.05,
    })));
    db.prepare(
      `INSERT INTO forecasts (metric, source, author, target_date, predicted_value, direction, probability, made_at, horizon_days, notes)
       VALUES ('event', 'polymarket', 'polymarket:will-gold-hit-4000', ?, 0.45, null, 0.45, '2026-12-01', 30, 'Will Gold (GC) hit $4,000?')`,
    ).run(today);
    const app = express();
    app.use(express.json());
    registerGliRoutes(app, db, { fetcher: loggingFetcher(log) });
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => server.close());

  it("sync → 200 checked 1 / resolved 1; повтор → checked 0; book-audit brierSample 1", async () => {
    const res = await fetch(`${baseUrl}/api/gli/resolve-events`, {
      method: "POST", headers: { "content-type": "application/json", ...AUTH },
      body: JSON.stringify({ sync: true }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ mode: "sync", checked: 1, resolved: 1, skipped: 0, errors: [] });
    const repeat = await fetch(`${baseUrl}/api/gli/resolve-events`, {
      method: "POST", headers: { "content-type": "application/json", ...AUTH },
      body: JSON.stringify({ sync: true }),
    });
    expect(await repeat.json()).toEqual({ mode: "sync", checked: 0, resolved: 0, skipped: 0, errors: [] });
    const audit = await fetch(`${baseUrl}/api/gli/book-audit`);
    const body = await audit.json() as { summaries: Array<{ source: string; brierSample: number; avgBrier: number | null }> };
    const pm = body.summaries.find((s) => s.source === "polymarket")!;
    expect(pm.brierSample).toBe(1);
    expect(pm.avgBrier).toBeCloseTo((0.45 - 1) ** 2, 6);
  });
});
