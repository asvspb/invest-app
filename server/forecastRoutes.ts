/**
 * @fileoverview REST API for the forecast book (/api/fc/*). All SQL uses ?-placeholders.
 */

import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import { getDb } from "./db";
import { daysBetween, nearestObservation, scoreForecast } from "./score";
import { lookupEventResolution } from "./polymarket-resolve";
import { FORECAST_METRICS } from "../src/shared/types";
import type { Forecast, ForecastMetric, Observation, ScoredForecast } from "../src/shared/types";
import { summarizeScoresBySource } from "../src/shared/forecast-calibration";
import { captureMarketImpliedForecast } from "./market-implied-snapshot";

const DIRECTIONS = ["up", "down", "flat"] as const;
type Direction = (typeof DIRECTIONS)[number];

const isMetric = (value: unknown): value is ForecastMetric =>
  typeof value === "string" && (FORECAST_METRICS as readonly string[]).includes(value);

const bad = (res: Response, error: string): void => {
  res.status(400).json({ error });
};

// Moscow date: UTC would shift the open/score boundary between 00:00 and 03:00 MSK.
const todayIso = (): string =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });

function parseForecastBody(body: unknown): { error: string } | { data: Omit<Forecast, "id"> } {
  if (typeof body !== "object" || body === null) return { error: "body required" };
  const b = body as Record<string, unknown>;

  if (!isMetric(b.metric)) {
    return { error: `unknown metric; allowed: ${FORECAST_METRICS.join(", ")}` };
  }
  if (typeof b.source !== "string" || b.source.trim() === "") return { error: "source required" };
  if (typeof b.target_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.target_date)) {
    return { error: "target_date must be YYYY-MM-DD" };
  }
  const predicted = Number(b.predicted_value);
  if (!Number.isFinite(predicted)) return { error: "predicted_value must be a number" };

  let direction: Direction | null = null;
  if (b.direction !== undefined && b.direction !== null) {
    if (!(DIRECTIONS as readonly string[]).includes(String(b.direction))) {
      return { error: "direction must be up | down | flat" };
    }
    direction = String(b.direction) as Direction;
  }

  let probability: number | null = null;
  if (b.probability !== undefined && b.probability !== null) {
    const p = Number(b.probability);
    if (!Number.isFinite(p) || p < 0 || p > 1) return { error: "probability must be 0..1" };
    probability = p;
  }

  const notes = typeof b.notes === "string" && b.notes.trim() !== "" ? b.notes : null;
  if (b.metric === "event" && notes === null) return { error: "notes required for metric=event" };

  const madeAt = new Date().toISOString();
  return {
    data: {
      metric: b.metric,
      source: b.source,
      author: typeof b.author === "string" && b.author !== "" ? b.author : null,
      target_date: b.target_date,
      predicted_value: predicted,
      direction,
      probability,
      made_at: madeAt,
      horizon_days: Math.round(daysBetween(madeAt, b.target_date)),
      notes,
    },
  };
}

function scoreForecasts(db: Database.Database): ScoredForecast[] {
  const past = db
    .prepare("SELECT * FROM forecasts WHERE target_date < ? ORDER BY target_date")
    .all(todayIso()) as Forecast[];
  const allObs = db.prepare("SELECT * FROM observations ORDER BY as_of_date").all() as Observation[];

  return past.map((forecast) => {
    if (forecast.metric === "event") {
      // G4: исход event-контракта — 0|1 из observations (event_res:||author).
      const outcome = forecast.author !== null
        ? lookupEventResolution(db, forecast.author, forecast.target_date)
        : null;
      return { forecast, score: scoreForecast(forecast, outcome, null), note: "event: Brier only at resolution" };
    }
    const series = allObs.filter((o) => o.metric === forecast.metric);
    const actual = nearestObservation(series, forecast.target_date);
    const baseline = nearestObservation(series, forecast.made_at.slice(0, 10));
    return {
      forecast,
      score: scoreForecast(forecast, actual?.value ?? null, baseline?.value ?? null),
    };
  });
}

export function registerForecastRoutes(app: Express): void {
  app.post("/api/fc/forecasts", (req: Request, res: Response) => {
    const parsed = parseForecastBody(req.body);
    if ("error" in parsed) return bad(res, parsed.error);
    const d = parsed.data;
    const info = getDb()
      .prepare(
        `INSERT INTO forecasts
         (metric, source, author, target_date, predicted_value, direction, probability, made_at, horizon_days, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        d.metric, d.source, d.author, d.target_date, d.predicted_value,
        d.direction, d.probability, d.made_at, d.horizon_days, d.notes,
      );
    const row = getDb()
      .prepare("SELECT * FROM forecasts WHERE id = ?")
      .get(info.lastInsertRowid) as Forecast;
    res.status(201).json(row);
  });

  app.get("/api/fc/forecasts", (req: Request, res: Response) => {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (typeof req.query.metric === "string") {
      if (!isMetric(req.query.metric)) return bad(res, "unknown metric");
      clauses.push("metric = ?");
      params.push(req.query.metric);
    }
    if (req.query.open === "true") {
      clauses.push("target_date >= ?");
      params.push(todayIso());
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = getDb()
      .prepare(`SELECT * FROM forecasts ${where} ORDER BY target_date, id`)
      .all(...params) as Forecast[];
    res.json(rows);
  });

  app.delete("/api/fc/forecasts/:id", (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return bad(res, "id must be an integer");
    const info = getDb().prepare("DELETE FROM forecasts WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "not found" });
      return;
    }
    console.info(`Forecast #${id} deleted (history of the score map stays honest)`);
    res.status(204).end();
  });

  app.post("/api/fc/observations", (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    if (typeof b !== "object" || b === null) return bad(res, "body required");
    if (!isMetric(b.metric)) {
      return bad(res, `unknown metric; allowed: ${FORECAST_METRICS.join(", ")}`);
    }
    if (typeof b.as_of_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.as_of_date)) {
      return bad(res, "as_of_date must be YYYY-MM-DD");
    }
    const value = Number(b.value);
    if (!Number.isFinite(value)) return bad(res, "value must be a number");
    if (typeof b.source !== "string" || b.source === "") return bad(res, "source required");

    try {
      const replace = req.query.replace === "true";
      const sql = replace
        ? `INSERT INTO observations (metric, as_of_date, value, source) VALUES (?, ?, ?, ?)
           ON CONFLICT(metric, as_of_date, source) DO UPDATE SET value = excluded.value`
        : `INSERT INTO observations (metric, as_of_date, value, source) VALUES (?, ?, ?, ?)`;
      const info = getDb().prepare(sql).run(b.metric, b.as_of_date, value, b.source);
      const row = getDb()
        .prepare("SELECT * FROM observations WHERE id = ?")
        .get(info.lastInsertRowid) as Observation;
      res.status(replace ? 200 : 201).json(row);
    } catch (err) {
      if (err instanceof Error && err.message.includes("UNIQUE")) {
        res.status(409).json({ error: "observation exists; use ?replace=true" });
        return;
      }
      throw err;
    }
  });

  app.get("/api/fc/observations", (req: Request, res: Response) => {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (typeof req.query.metric === "string") {
      if (!isMetric(req.query.metric)) return bad(res, "unknown metric");
      clauses.push("metric = ?");
      params.push(req.query.metric);
    }
    if (typeof req.query.from === "string") {
      clauses.push("as_of_date >= ?");
      params.push(req.query.from);
    }
    if (typeof req.query.to === "string") {
      clauses.push("as_of_date <= ?");
      params.push(req.query.to);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = getDb()
      .prepare(`SELECT * FROM observations ${where} ORDER BY as_of_date, id`)
      .all(...params) as Observation[];
    res.json(rows);
  });

  app.get("/api/fc/score", (_req: Request, res: Response) => {
    res.json(scoreForecasts(getDb()));
  });

  app.get("/api/fc/score/by-source", (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const scored = scoreForecasts(getDb());
    res.json({
      sources: summarizeScoresBySource(scored),
      totalEvaluated: scored.filter((row) => row.score.absError !== null).length,
    });
  });

  app.post("/api/fc/market-implied/snapshot", (_req: Request, res: Response) => {
    try {
      const result = captureMarketImpliedForecast(getDb());
      res.status(result.created ? 201 : 200).json({
        created: result.created,
        reason: result.reason,
        forecast: result.forecast,
      });
    } catch (err) {
      console.error("Market implied snapshot route failed:", (err as Error).message);
      res.status(500).json({ error: "snapshot_failed" });
    }
  });
}
