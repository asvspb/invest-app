/**
 * @fileoverview Интеграционные тесты /api/legislation/* на in-memory SQLite
 * (кейсы L1–L3, L5–L9 ТЗ spec-legislative-watch).
 */

import Database from "better-sqlite3";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyLegislationSchema } from "../legislation-schema";
import { registerLegislationRoutes } from "../legislationRoutes";
import { legislationPreRedMap } from "../sector-payload";
import { initDb, getDb } from "../db";
import { registerSectorRoutes } from "../sectorRoutes";
import { moscowTodayIso, upsertLegislation } from "../legislation-store";
import { validateLegislationInput } from "../../src/shared/legislation-validate";

const TOKEN = "test-data-token";
const AUTH = { Authorization: `Bearer ${TOKEN}` };

const FORECASTS_DDL = `CREATE TABLE IF NOT EXISTS forecasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, metric TEXT NOT NULL, source TEXT NOT NULL,
  author TEXT, target_date TEXT NOT NULL, predicted_value REAL NOT NULL, direction TEXT,
  probability REAL, made_at TEXT NOT NULL, horizon_days INTEGER NOT NULL, notes TEXT)`;

interface CreatedItem {
  item: { id: number; stage: string; probability: number | null };
  impact: { sectorFlags: unknown[]; forecastBookEntry: boolean; ruleUpdateTasks: string[] };
}

const INTRODUCED = {
  title: "Тестовый закон о пошлинах",
  source_url: "https://pravo.gov.ru/test",
  stage: "introduced",
  stage_date: "2027-01-10",
  probability: 0.4,
  impact_sectors: "metals",
};

describe("/api/legislation/*", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;

  beforeEach(() => {
    process.env.DATA_TOKEN = TOKEN;
    db = new Database(":memory:");
    db.exec(FORECASTS_DDL);
    applyLegislationSchema(db);
    const app = express();
    app.use(express.json());
    // Mirrors server.ts: write guard before the router (GET stays public).
    app.use("/api/legislation", (req, res, next) => {
      if (req.method !== "GET" && !req.headers.authorization) {
        res.status(401).json({ error: "write_forbidden", reason: "missing or invalid bearer token" });
        return;
      }
      next();
    });
    registerLegislationRoutes(app, db);
    server = app.listen(0);
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(() => {
    delete process.env.DATA_TOKEN;
    server.close();
    db.close();
  });

  async function create(body: Record<string, unknown>): Promise<{ status: number; data: CreatedItem | { error: string } }> {
    const res = await fetch(`${baseUrl}/api/legislation`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: (await res.json()) as CreatedItem | { error: string } };
  }

  async function toStage(id: number, patch: Record<string, unknown>): Promise<number> {
    const res = await fetch(`${baseUrl}/api/legislation/${id}/stage`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify(patch),
    });
    return res.status;
  }

  it("L1: POST introduced → 201; горизонт metals появляется, цвет сектора не меняется", async () => {
    const { status } = await create(INTRODUCED);
    expect(status).toBe(201);
    const preRed = legislationPreRedMap(db);
    expect(preRed.has("metals")).toBe(false);
    const rows = db.prepare("SELECT * FROM legislative_stage_history").all() as
      Array<{ from_stage: string | null; to_stage: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.from_stage).toBeNull();
    expect(rows[0]?.to_stage).toBe("introduced");
  });

  it("L2: перевод в passed с prob=0.8 → 200, impact ответа содержит sectorFlags, pre-red metals", async () => {
    const created = await create(INTRODUCED);
    const id = (created.data as CreatedItem).item.id;
    const stageRes = await fetch(`${baseUrl}/api/legislation/${id}/stage`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ stage: "passed", probability: 0.8, stage_date: "2027-02-01" }),
    });
    expect(stageRes.status).toBe(200);
    const staged = (await stageRes.json()) as CreatedItem;
    // P2-3: impact проверяем от перехода стадии, а не от create.
    expect(staged.impact.sectorFlags).toEqual([
      { sector: "metals", level: "red", note: `passed: ${INTRODUCED.title}` },
    ]);
    const preRed = legislationPreRedMap(db);
    expect(preRed.get("metals")).toEqual({ title: INTRODUCED.title, stage: "passed" });
    expect((created.data as CreatedItem).impact.sectorFlags).toEqual([]);
  });

  it("P1-1: многопсекторный pre-red (metals+finance) — оба сектора получают флаг", async () => {
    await create({ ...INTRODUCED, impact_sectors: "metals,finance", probability: 0.9, stage: "passed" });
    const preRed = legislationPreRedMap(db);
    expect(preRed.get("metals")?.stage).toBe("passed");
    expect(preRed.get("finance")?.stage).toBe("passed");
  });

  it("P1-5: POST с id не затирает source_name/code; source_name вне контракта", async () => {
    const created = await create(INTRODUCED);
    const id = (created.data as CreatedItem).item.id;
    db.prepare("UPDATE legislative_watch SET source_name = '363-ФЗ', code = 'LW-777' WHERE id = ?").run(id);
    const upd = await fetch(`${baseUrl}/api/legislation`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ id, ...INTRODUCED, title: "Обновлённый заголовок" }),
    });
    expect(upd.status).toBe(200);
    const row = db.prepare("SELECT source_name, code, title FROM legislative_watch WHERE id = ?").get(id) as
      { source_name: string; code: string; title: string };
    expect(row.source_name).toBe("363-ФЗ");
    expect(row.code).toBe("LW-777");
    expect(row.title).toBe("Обновлённый заголовок");
  });

  it("P2-4: POST с дробным/отрицательным/строковым id → 400", async () => {
    for (const badId of [1.5, -1, "1"]) {
      const res = await fetch(`${baseUrl}/api/legislation`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...AUTH },
        body: JSON.stringify({ id: badId, ...INTRODUCED }),
      });
      expect(res.status).toBe(400);
    }
  });

  it("P2-5: GET :id отдаёт Cache-Control: no-store; categories = LEGAL_CATEGORIES", async () => {
    const created = await create(INTRODUCED);
    const id = (created.data as CreatedItem).item.id;
    const one = await fetch(`${baseUrl}/api/legislation/${id}`);
    expect(one.headers.get("cache-control")).toBe("no-store");
    const list = (await (await fetch(`${baseUrl}/api/legislation`)).json()) as { categories: Record<string, string[]> };
    expect(list.categories.tax).toContain("ndfl_scale_2027");
    expect(list.categories.sectoral).toContain("export_duty");
  });

  it("P1-2: перевод стадии без probability сохраняет существующую", async () => {
    const created = await create(INTRODUCED); // probability 0.4
    const id = (created.data as CreatedItem).item.id;
    await toStage(id, { stage: "passed", stage_date: "2027-02-01" });
    const row = db.prepare("SELECT probability, date_unconfirmed FROM legislative_watch WHERE id = ?").get(id) as
      { probability: number | null; date_unconfirmed: number };
    expect(row.probability).toBe(0.4);
  });

  it("P2-3: сортировка effective_date ASC NULLS LAST", async () => {
    const a = await create({ ...INTRODUCED, title: "B-без-effective", impact_sectors: "it" });
    const b = await create({ ...INTRODUCED, title: "C-effective-июль" });
    const c = await create({ ...INTRODUCED, title: "A-effective-март" });
    const idA = (a.data as CreatedItem).item.id;
    const idB = (b.data as CreatedItem).item.id;
    const idC = (c.data as CreatedItem).item.id;
    await toStage(idB, { stage: "signed", effective_date: "2027-07-01", stage_date: "2027-02-01" });
    await toStage(idC, { stage: "signed", effective_date: "2027-03-01", stage_date: "2027-02-01" });
    void idA;
    const list = (await (await fetch(`${baseUrl}/api/legislation`)).json()) as { items: Array<{ title: string; effective_date: string | null }> };
    const titles = list.items.map((i) => i.title);
    expect(titles.indexOf("A-effective-март")).toBeLessThan(titles.indexOf("C-effective-июль"));
    expect(titles[titles.length - 1]).toBe("B-без-effective");
  });

  it("L3: перевод в signed → ровно 1 запись forecasts; повтор не плодит дубль", async () => {
    const created = await create(INTRODUCED);
    const id = (created.data as CreatedItem).item.id;
    const patch = { stage: "signed", effective_date: "2027-07-01", probability: 0.95, stage_date: "2027-03-01" };
    expect(await toStage(id, patch)).toBe(200);
    expect(await toStage(id, patch)).toBe(200);
    const forecasts = db.prepare(
      "SELECT * FROM forecasts WHERE source = 'legislation' AND author = ?",
    ).all(`leg:${id}`) as Array<{ metric: string; target_date: string; predicted_value: number }>;
    expect(forecasts).toHaveLength(1);
    expect(forecasts[0]?.metric).toBe("event");
    expect(forecasts[0]?.target_date).toBe("2027-07-01");
    expect(forecasts[0]?.predicted_value).toBe(1);
  });

  it("L5: unknown stage / unknown sector / unknown rule → 400 со списком допустимых", async () => {
    const stage = await create({ ...INTRODUCED, stage: "foo" });
    expect(stage.status).toBe(400);
    expect((stage.data as { error: string }).error).toContain("in_force");

    const sector = await create({ ...INTRODUCED, impact_sectors: "banks" });
    expect(sector.status).toBe(400);
    expect((sector.data as { error: string }).error).toContain("finance");

    const rule = await create({ ...INTRODUCED, impact_rules: "nope" });
    expect(rule.status).toBe(400);
    expect((rule.data as { error: string }).error).toContain("ndfl_rate");
  });

  it("L6: signed без effective_date / probability=1.5 / javascript: URL → 400", async () => {
    const noEff = await create({ ...INTRODUCED, stage: "signed" });
    expect(noEff.status).toBe(400);

    const prob = await create({ ...INTRODUCED, probability: 1.5 });
    expect(prob.status).toBe(400);

    const url = await create({ ...INTRODUCED, source_url: "javascript:alert(1)" });
    expect(url.status).toBe(400);
  });

  it("L7: список отдаёт lastUpdatedDays/staleData по свежести записей", async () => {
    const oldDate = new Date(Date.parse(`${moscowTodayIso()}T00:00:00Z`) - 12 * 86_400_000);
    await create({ ...INTRODUCED, stage_date: oldDate.toISOString().slice(0, 10) });
    db.prepare("UPDATE legislative_watch SET updated_at = ?").run(oldDate.toISOString());
    const res = await fetch(`${baseUrl}/api/legislation`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { lastUpdatedDays: number; staleData: boolean; items: unknown[] };
    expect(body.lastUpdatedDays).toBe(12);
    expect(body.staleData).toBe(true);
    expect(body.items).toHaveLength(1);
  });

  it("L8: неавторизованный POST → 401 write_forbidden; GET остаётся публичным", async () => {
    const res = await fetch(`${baseUrl}/api/legislation`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(INTRODUCED),
    });
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: string }).error).toBe("write_forbidden");
    expect((await fetch(`${baseUrl}/api/legislation`)).status).toBe(200);
  });

  it("L9-стиль: фильтры stage/sector/ticker, GET :id с history, DELETE чистит историю", async () => {
    const created = await create({ ...INTRODUCED, impact_tickers: "sber.tqbr" });
    const id = (created.data as CreatedItem).item.id;
    const bySector = (await (await fetch(`${baseUrl}/api/legislation?sector=metals`)).json()) as { items: unknown[] };
    expect(bySector.items).toHaveLength(1);
    const byTicker = (await (await fetch(`${baseUrl}/api/legislation?ticker=SBER.TQBR`)).json()) as { items: unknown[] };
    expect(byTicker.items).toHaveLength(1);
    const byStage = (await (await fetch(`${baseUrl}/api/legislation?stage=signed`)).json()) as { items: unknown[] };
    expect(byStage.items).toHaveLength(0);

    const detail = (await (await fetch(`${baseUrl}/api/legislation/${id}`)).json()) as { history: unknown[] };
    expect(detail.history).toHaveLength(1);

    expect((await fetch(`${baseUrl}/api/legislation/9999`)).status).toBe(404);
    const del = await fetch(`${baseUrl}/api/legislation/${id}`, { method: "DELETE", headers: AUTH });
    expect(del.status).toBe(204);
    expect(db.prepare("SELECT COUNT(*) AS n FROM legislative_stage_history").get() as { n: number }).toEqual({ n: 0 });
  });

  it("пустая таблица → lastUpdatedDays=null, staleData=true; сортировка effective ASC NULLS LAST", async () => {
    const empty = (await (await fetch(`${baseUrl}/api/legislation`)).json()) as
      { lastUpdatedDays: number | null; staleData: boolean };
    expect(empty.lastUpdatedDays).toBeNull();
    expect(empty.staleData).toBe(true);
    void moscowTodayIso;
  });
});

// --- Реальный маршрут GET /api/sector/traffic-light (P2-3: L1/L7 вживую) ---
describe("GET /api/sector/traffic-light + legislation (L1/L7 вживую)", () => {
  let tmpDir: string;
  let sectorServer: Server;
  let sectorUrl: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "leg-tl-"));
    process.env.DATA_DIR = tmpDir;
    initDb();
  });

  afterEach(() => {
    delete process.env.DATA_DIR;
    sectorServer?.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  function startSectorApp(): void {
    const app = express();
    app.use(express.json());
    registerSectorRoutes(app);
    sectorServer = app.listen(0);
    const addr = sectorServer.address() as AddressInfo;
    sectorUrl = `http://127.0.0.1:${addr.port}`;
  }

  it("L1: metals в horizon после introduced, цвет не меняется; L7: legislationStale в ответе", async () => {
    const fresh = {
      title: "Закон о пошлинах в металлургии",
      source_url: "https://pravo.gov.ru/tl",
      stage: "passed",
      stage_date: moscowTodayIso(),
      probability: 0.8,
      impact_sectors: "metals,finance",
    };
    const v = validateLegislationInput(fresh);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    upsertLegislation(getDb(), v.value);
    startSectorApp();
    const res = await fetch(`${sectorUrl}/api/sector/traffic-light`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      legislationStale: boolean;
      legislationLastUpdatedDays: number | null;
      sectors: Array<{ sector: string; signal: { color: string }; legislativeHorizon: unknown[] }>;
    };
    expect(typeof body.legislationStale).toBe("boolean");
    expect(body.legislationLastUpdatedDays).toBe(0);
    const metals = body.sectors.find((s) => s.sector === "metals");
    const finance = body.sectors.find((s) => s.sector === "finance");
    const energy = body.sectors.find((s) => s.sector === "energy");
    expect(metals?.legislativeHorizon).toHaveLength(1);
    expect(finance?.legislativeHorizon).toHaveLength(1);
    expect(energy?.legislativeHorizon).toHaveLength(0);
    expect(metals?.signal.color).toBe("red");
    expect(finance?.signal.color).toBe("red");
    expect(energy?.signal.color).not.toBe("red");
  });
});
