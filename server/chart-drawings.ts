/**
 * @fileoverview Chart drawings (trendline / channel / fib) — SQLite CRUD + REST.
 * A drawing is stored in (time, price), one set per ticker for all timeframes.
 *
 * GET    /api/chart/drawings?ticker=...
 * POST   /api/chart/drawings            { ticker, tool_type, points[, style_json] }
 * PATCH  /api/chart/drawings/:id        { points? , style_json? }
 * DELETE /api/chart/drawings/:id
 */

import crypto from "node:crypto";
import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import { getDb } from "./db";
import { MAX_PROJECTION_DAYS } from "../src/shared/chart-drawings-projection";
import { isSupportedTicker } from "./chart-feed";
import { isSyntheticNegativeAllowed } from "../src/shared/synthetic-series";
import { requireWriteAccess } from "./write-access";
import {
  CHART_DRAWING_TOOLS,
  DRAWING_TOOL_POINTS,
  validateDrawingStyleJson,
  type ChartDrawing,
  type ChartDrawingTool,
  type DrawingPoint,
} from "../src/shared/chart-geometry";

const MAX_DRAWINGS_PER_TICKER = 100;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * Горизонт проекции вправо — тот же, что у клиента (`MAX_PROJECTION_DAYS`):
 * канал/линию можно продлить в будущее до 10 лет, дальше — отказ (защита от
 * битых координат, которые раньше давали якоря 2042/2115).
 */
export const MAX_FUTURE_DAYS = MAX_PROJECTION_DAYS;
const MS_PER_DAY = 86_400_000;

interface DrawingRow {
  id: string;
  ticker: string;
  tool_type: string;
  points_json: string;
  style_json: string | null;
  scale_mode: string;
  created_at: string;
  updated_at: string;
}

export type DrawingValidation =
  | { ok: true; value: ChartDrawing }
  | { ok: false; status: 400; error: string };

function parsePoints(raw: unknown, allowNegative = false): DrawingPoint[] | null {
  if (!Array.isArray(raw)) return null;
  const points: DrawingPoint[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) return null;
    const { time, price } = item as { time?: unknown; price?: unknown };
    if (typeof time !== "string" || !ISO_DATE_RE.test(time)) return null;
    if (Number.isNaN(Date.parse(`${time}T00:00:00Z`))) return null;
    if (typeof price !== "number" || !Number.isFinite(price)) return null;
    if (!allowNegative && price <= 0) return null;
    points.push({ time, price });
  }
  return points;
}

/**
 * True when the anchor date lies further in the future than today + MAX_FUTURE_DAYS.
 * Клиент разрешает проекции вправо до того же горизонта, поэтому дата за ним —
 * признак битого клиента/данных: фигура отклоняется с 400.
 */
export function isBeyondDateLimit(time: string, now: Date = new Date()): boolean {
  const ms = Date.parse(`${time}T00:00:00Z`);
  if (Number.isNaN(ms)) return false;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return ms > today + MAX_FUTURE_DAYS * MS_PER_DAY;
}

function hasFutureAnchor(points: DrawingPoint[]): boolean {
  return points.some((point) => isBeyondDateLimit(point.time));
}

/** Full drawing on create; `id` is assigned by the route. */
export function validateNewDrawing(body: unknown): DrawingValidation {
  if (typeof body !== "object" || body === null) return { ok: false, status: 400, error: "body required" };
  const { ticker, tool_type, points: rawPoints, style_json } = body as Record<string, unknown>;
  if (typeof ticker !== "string" || !isSupportedTicker(ticker)) {
    return { ok: false, status: 400, error: "unsupported ticker" };
  }
  if (typeof tool_type !== "string" || !(CHART_DRAWING_TOOLS as readonly string[]).includes(tool_type)) {
    return { ok: false, status: 400, error: `tool_type must be one of: ${CHART_DRAWING_TOOLS.join(", ")}` };
  }
  const points = parsePoints(rawPoints, isSyntheticNegativeAllowed(ticker));
  if (!points || points.length !== DRAWING_TOOL_POINTS[tool_type as ChartDrawingTool]) {
    return { ok: false, status: 400, error: `points must contain ${DRAWING_TOOL_POINTS[tool_type as ChartDrawingTool]} items` };
  }
  if (hasFutureAnchor(points)) {
    return { ok: false, status: 400, error: `point date is more than ${MAX_FUTURE_DAYS} days in the future` };
  }
  const style = validateDrawingStyleJson(style_json);
  if (style === undefined) return { ok: false, status: 400, error: "style_json must be a JSON string" };
  const now = new Date().toISOString();
  return {
    ok: true,
    value: {
      id: "", ticker, tool_type: tool_type as ChartDrawingTool, points,
      style_json: style, scale_mode: "linear", created_at: now, updated_at: now,
    },
  };
}

/** Partial update: at least one of points / style_json, points keep the tool's arity. */
export function validateDrawingPatch(
  tool: ChartDrawingTool,
  body: unknown,
  allowNegative = false,
): DrawingValidation {
  if (typeof body !== "object" || body === null) return { ok: false, status: 400, error: "body required" };
  const { points: rawPoints, style_json } = body as Record<string, unknown>;
  if (rawPoints === undefined && style_json === undefined) {
    return { ok: false, status: 400, error: "nothing to update" };
  }
  const points = rawPoints === undefined ? null : parsePoints(rawPoints, allowNegative);
  if (rawPoints !== undefined && (!points || points.length !== DRAWING_TOOL_POINTS[tool])) {
    return { ok: false, status: 400, error: `points must contain ${DRAWING_TOOL_POINTS[tool]} items` };
  }
  if (points && hasFutureAnchor(points)) {
    return { ok: false, status: 400, error: `point date is more than ${MAX_FUTURE_DAYS} days in the future` };
  }
  const style = validateDrawingStyleJson(style_json);
  if (style === undefined) return { ok: false, status: 400, error: "style_json must be a JSON string" };
  return {
    ok: true,
    value: {
      id: "", ticker: "", tool_type: tool, points: points ?? [],
      style_json: style, scale_mode: "linear", created_at: "", updated_at: new Date().toISOString(),
    },
  };
}

/** Points from the stored JSON; a corrupted row yields an empty list instead of a 500. */
function parsePointsJson(json: string, allowNegative = false): DrawingPoint[] {
  try {
    return parsePoints(JSON.parse(json), allowNegative) ?? [];
  } catch (error) {
    console.error("Chart drawing points_json is corrupted:", (error as Error).message);
    return [];
  }
}

function toDrawing(row: DrawingRow): ChartDrawing {
  return {
    id: row.id,
    ticker: row.ticker,
    tool_type: row.tool_type as ChartDrawingTool,
    points: parsePointsJson(row.points_json, isSyntheticNegativeAllowed(row.ticker)),
    style_json: row.style_json,
    scale_mode: row.scale_mode as "linear",
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function listDrawings(db: Database.Database, ticker: string): ChartDrawing[] {
  const rows = db.prepare(
    "SELECT * FROM chart_drawings WHERE ticker = ? ORDER BY created_at, id",
  ).all(ticker) as DrawingRow[];
  return rows.map(toDrawing);
}

export function countDrawings(db: Database.Database, ticker: string): number {
  const row = db.prepare("SELECT COUNT(*) AS n FROM chart_drawings WHERE ticker = ?").get(ticker) as { n: number };
  return row.n;
}

export function insertDrawing(db: Database.Database, drawing: ChartDrawing): void {
  db.prepare(
    `INSERT INTO chart_drawings (id, ticker, tool_type, points_json, style_json, scale_mode, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    drawing.id, drawing.ticker, drawing.tool_type, JSON.stringify(drawing.points),
    drawing.style_json, drawing.scale_mode, drawing.created_at, drawing.updated_at,
  );
}

function readDrawing(db: Database.Database, id: string): ChartDrawing | null {
  const row = db.prepare("SELECT * FROM chart_drawings WHERE id = ?").get(id) as DrawingRow | undefined;
  return row ? toDrawing(row) : null;
}

function rejectInvalid(res: Response, result: Extract<DrawingValidation, { ok: false }>): void {
  res.status(result.status).json({ error: result.error });
}

export function registerChartDrawingRoutes(app: Express, db?: Database.Database): void {
  const database = (): Database.Database => db ?? getDb();

  app.get("/api/chart/drawings", (req: Request, res: Response) => {
    const ticker = String(req.query.ticker ?? "");
    if (!isSupportedTicker(ticker)) {
      res.status(400).json({ error: "unsupported ticker", ticker });
      return;
    }
    res.json({ ticker, drawings: listDrawings(database(), ticker) });
  });

  app.post("/api/chart/drawings", requireWriteAccess, (req: Request, res: Response) => {
    const result = validateNewDrawing(req.body);
    if (!result.ok) {
      rejectInvalid(res, result);
      return;
    }
    const store = database();
    const drawing = result.value;
    if (countDrawings(store, drawing.ticker) >= MAX_DRAWINGS_PER_TICKER) {
      res.status(409).json({ error: `limit: max ${MAX_DRAWINGS_PER_TICKER} drawings per ticker` });
      return;
    }
    const saved = { ...drawing, id: crypto.randomUUID() };
    insertDrawing(store, saved);
    res.status(201).json(saved);
  });

  app.patch("/api/chart/drawings/:id", requireWriteAccess, (req: Request, res: Response) => {
    const store = database();
    const existing = readDrawing(store, String(req.params.id));
    if (!existing) {
      res.status(404).json({ error: "drawing not found" });
      return;
    }
    const result = validateDrawingPatch(
      existing.tool_type,
      req.body,
      isSyntheticNegativeAllowed(existing.ticker),
    );
    if (!result.ok) {
      rejectInvalid(res, result);
      return;
    }
    const patch = result.value;
    const updated: ChartDrawing = {
      ...existing,
      points: patch.points.length > 0 ? patch.points : existing.points,
      style_json: req.body.style_json === undefined ? existing.style_json : patch.style_json,
      updated_at: patch.updated_at,
    };
    store.prepare(
      "UPDATE chart_drawings SET points_json = ?, style_json = ?, updated_at = ? WHERE id = ?",
    ).run(JSON.stringify(updated.points), updated.style_json, updated.updated_at, updated.id);
    res.json(updated);
  });

  app.delete("/api/chart/drawings/:id", requireWriteAccess, (req: Request, res: Response) => {
    const info = database().prepare("DELETE FROM chart_drawings WHERE id = ?").run(String(req.params.id));
    if (info.changes === 0) {
      res.status(404).json({ error: "drawing not found" });
      return;
    }
    res.status(204).end();
  });
}

