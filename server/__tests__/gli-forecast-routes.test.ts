/**
 * @fileoverview GLI Этап G3: HTTP-маршруты снапшота/аудита (GL-T26) на
 * :memory: SQLite — requireWriteAccess, checksum кэша, TD-49 = 0.
 * Выделено из gli-snapshot.test.ts по лимиту <300 строк/файл (AGENTS §6.1).
 */

import Database from "better-sqlite3";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerGliRoutes } from "../gli-routes";
import { gliDatasetStateKey } from "../gli-dataset";
import { dates, seedGliForecastDb, vrows } from "./gli-snapshot.test-helpers";

const TOKEN = "test-data-token";
const AUTH = { Authorization: `Bearer ${TOKEN}` };

describe("GL-T26: /api/gli/snapshot + /api/gli/book-audit + checksum", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;

  beforeEach(() => {
    process.env.DATA_TOKEN = TOKEN;
    db = new Database(":memory:");
    seedGliForecastDb(db);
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
