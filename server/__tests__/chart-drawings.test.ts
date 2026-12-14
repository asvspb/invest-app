import Database from "better-sqlite3";
import express from "express";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { registerChartDrawingRoutes } from "../chart-drawings";

const DRAWING = {
  ticker: "IMOEX",
  tool_type: "trendline",
  points: [{ time: "2026-10-01", price: 2500 }, { time: "2026-12-01", price: 2200 }],
};

let db: Database.Database;
let base: string;
let server: ReturnType<express.Express["listen"]>;

async function call(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const resp = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await resp.text();
  return { status: resp.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : null };
}

async function create(body: unknown = DRAWING): Promise<string> {
  const res = await call("POST", "/api/chart/drawings", body);
  if (res.status !== 201) throw new Error(`create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return String((res.body as { id: string }).id);
}

beforeEach(async () => {
  db = new Database(":memory:");
  applyChartSchema(db);
  const app = express();
  app.use(express.json());
  registerChartDrawingRoutes(app, db);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});

afterEach(async () => {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  db.close();
});

describe("chart-drawings: CRUD", () => {
  it("POST → GET → SQLite → PATCH → DELETE", async () => {
    expect((await call("GET", "/api/chart/drawings?ticker=IMOEX")).body).toEqual({ ticker: "IMOEX", drawings: [] });

    const id = await create();
    const stored = db.prepare("SELECT tool_type, scale_mode, points_json FROM chart_drawings WHERE id = ?")
      .get(id) as { tool_type: string; scale_mode: string; points_json: string };
    expect(stored.scale_mode).toBe("linear");
    expect(JSON.parse(stored.points_json)).toEqual(DRAWING.points);

    const list = await call("GET", "/api/chart/drawings?ticker=IMOEX");
    const drawings = list.body?.drawings as Array<{ id: string; points: unknown; style_json: unknown }>;
    expect(drawings).toHaveLength(1);
    expect(drawings[0]?.id).toBe(id);
    expect(drawings[0]?.points).toEqual(DRAWING.points);
    expect(drawings[0]?.style_json).toBeNull();

    const moved = [{ time: "2026-10-02", price: 2550 }, { time: "2026-12-02", price: 2250 }];
    const patched = await call("PATCH", `/api/chart/drawings/${id}`, { points: moved, style_json: '{"color":"#2962ff"}' });
    expect(patched.status).toBe(200);
    expect((patched.body as { points: unknown; style_json: unknown }).points).toEqual(moved);
    expect((patched.body as { style_json: unknown }).style_json).toBe('{"color":"#2962ff"}');

    const restyled = await call("PATCH", `/api/chart/drawings/${id}`, { style_json: null });
    expect((restyled.body as { points: unknown }).points).toEqual(moved);

    expect((await call("DELETE", `/api/chart/drawings/${id}`)).status).toBe(204);
    expect((await call("GET", "/api/chart/drawings?ticker=IMOEX")).body).toEqual({ ticker: "IMOEX", drawings: [] });
    expect((await call("DELETE", `/api/chart/drawings/${id}`)).status).toBe(404);
  });

  it("разметка не зависит от таймфрейма и чужого тикера", async () => {
    await create({ ...DRAWING, tool_type: "channel", points: [...DRAWING.points, { time: "2026-11-01", price: 2400 }] });
    await create({ ...DRAWING, tool_type: "fib" });
    await create({ ...DRAWING, ticker: "RGBI" });
    expect(((await call("GET", "/api/chart/drawings?ticker=IMOEX")).body?.drawings as unknown[])).toHaveLength(2);
    expect(((await call("GET", "/api/chart/drawings?ticker=RGBI")).body?.drawings as unknown[])).toHaveLength(1);
  });

  it("валидация: тикер, тип, число точек, цена, дата", async () => {
    const bad = async (body: unknown): Promise<number> => (await call("POST", "/api/chart/drawings", body)).status;
    expect(await bad({ ...DRAWING, ticker: "NOPE" })).toBe(400);
    expect((await call("GET", "/api/chart/drawings?ticker=NOPE")).status).toBe(400);
    expect(await bad({ ...DRAWING, tool_type: "arrow" })).toBe(400);
    expect(await bad({ ...DRAWING, tool_type: "channel" })).toBe(400);
    expect(await bad({ ...DRAWING, points: [DRAWING.points[0]] })).toBe(400);
    expect(await bad({ ...DRAWING, points: [{ time: "2026-13-40", price: 1 }, { time: "2026-12-01", price: 2 }] })).toBe(400);
    expect(await bad({ ...DRAWING, points: [{ time: "01-12-2026", price: 1 }, { time: "2026-12-01", price: 2 }] })).toBe(400);
    expect(await bad({ ...DRAWING, points: [{ time: "2026-11-01", price: 0 }, { time: "2026-12-01", price: 2 }] })).toBe(400);
    expect(await bad({ ...DRAWING, points: [{ time: "2026-11-01", price: -5 }, { time: "2026-12-01", price: 2 }] })).toBe(400);
    expect(await bad({ ...DRAWING, points: [{ time: "2026-11-01", price: "1" }, { time: "2026-12-01", price: 2 }] })).toBe(400);
    expect(await bad({ ...DRAWING, style_json: "not json" })).toBe(400);

    const id = await create();
    expect((await call("PATCH", `/api/chart/drawings/${id}`, { points: [{ time: "2026-11-01", price: 2 }] })).status).toBe(400);
    expect((await call("PATCH", `/api/chart/drawings/${id}`, {})).status).toBe(400);
    expect((await call("PATCH", "/api/chart/drawings/nope", { style_json: null })).status).toBe(404);
    expect((await call("PATCH", `/api/chart/drawings/${id}`, { style_json: "{}" })).status).toBe(200);
    expect((await call("PATCH", `/api/chart/drawings/${id}`, { style_json: '{"color":"#2962ff"}' })).status).toBe(200);
    expect((await call("PATCH", `/api/chart/drawings/${id}`, { style_json: '{"color":"red"}' })).status).toBe(400);
    expect((await call("PATCH", `/api/chart/drawings/${id}`, { style_json: '{"color":"#2962ff","x":1}' })).status).toBe(400);
  });

  it("проекция вправо разрешена до 10 лет, дальше — 400 (POST и PATCH)", async () => {
    const today = new Date();
    const iso = (offsetDays: number): string => new Date(Date.UTC(
      today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + offsetDays,
    )).toISOString().slice(0, 10);
    const post = async (body: unknown): Promise<number> => (await call("POST", "/api/chart/drawings", body)).status;
    // 8 дней и 3 года вперёд — валидные проекции канала.
    expect(await post({ ...DRAWING, points: [{ time: iso(8), price: 2500 }, { time: iso(1), price: 2200 }] })).toBe(201);
    expect(await post({ ...DRAWING, points: [{ time: iso(1100), price: 2500 }, { time: iso(1), price: 2200 }] })).toBe(201);
    // 3651 день — за горизонтом проекции.
    expect(await post({ ...DRAWING, points: [{ time: iso(3651), price: 2500 }, { time: iso(1), price: 2200 }] })).toBe(400);

    const id = await create();
    const ok = await call("PATCH", `/api/chart/drawings/${id}`, {
      points: [{ time: iso(400), price: 2500 }, { time: iso(1), price: 2200 }],
    });
    expect(ok.status).toBe(200);
    const far = await call("PATCH", `/api/chart/drawings/${id}`, {
      points: [{ time: iso(3651), price: 2500 }, { time: iso(1), price: 2200 }],
    });
    expect(far.status).toBe(400);
  });

  it("битый points_json в БД не роняет GET", async () => {
    const id = await create();
    db.prepare("UPDATE chart_drawings SET points_json = ? WHERE id = ?").run("{not json", id);
    const res = await call("GET", "/api/chart/drawings?ticker=IMOEX");
    expect(res.status).toBe(200);
    expect((res.body?.drawings as Array<{ points: unknown[] }>)[0]?.points).toEqual([]);
  });

  it("лимит 100 рисунков на тикер", async () => {
    for (let i = 0; i < 100; i += 1) {
      await create({ ...DRAWING, points: [{ time: "2026-10-01", price: 2500 + i }, { time: "2026-12-01", price: 2200 }] });
    }
    expect((await call("POST", "/api/chart/drawings", DRAWING)).status).toBe(409);
    expect((await call("POST", "/api/chart/drawings", { ...DRAWING, ticker: "RGBI" })).status).toBe(201);
  });
});
