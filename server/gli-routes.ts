/**
 * @fileoverview REST API GLI (spec-gli-stage1 §3.3, stage2 §3.2, stage4 §2.7):
 * открытые чтения статуса датасета/прогноза/моста (no-store) и защищённые
 * requireWriteAccess записи (синк винтажей, снимок, резолюция event).
 * 0 записей в chart_candles_daily (TD-49).
 */

import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import { GLI_DISCLAIMER_RU } from "../src/shared/gli-types";
import { getDb } from "./db";
import { requireWriteAccess } from "./write-access";
import { buildGliDatasetStatus } from "./gli-dataset";
import { buildGliForecastPayload, clearGliForecastCache } from "./gli-forecast";
import { refreshGliVintages, type GliSyncOptions } from "./gli-fred-cftc";
import { buildGliBookComparison, captureGliForecastSnapshot } from "./gli-snapshot";
import { buildGliRubBridgePayload } from "./gli-rub-bridge";
import {
  resolveClosedPolymarketEvents, upsertEventResolution, type EventOutcome,
} from "./polymarket-resolve";

interface SyncRequestBody {
  full?: unknown;
}

interface SnapshotRequestBody {
  horizon?: unknown;
}

interface ResolveEventsRequestBody {
  author?: unknown;
  targetDate?: unknown;
  outcome?: unknown;
  sync?: unknown;
}

interface GliSyncResponse {
  synced: Record<string, number>;
  failed: string[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function fail500(res: Response, err: unknown, label: string, code: string): void {
  console.error(`gli ${label} failed:`, (err as Error).message);
  res.status(500).json({ error: code });
}

function handleDatasetStatus(db: Database.Database, _req: Request, res: Response): void {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json({ ...buildGliDatasetStatus(db), disclaimer: GLI_DISCLAIMER_RU });
  } catch (err) {
    fail500(res, err, "dataset-status", "gli_dataset_error");
  }
}

function handleForecast(db: Database.Database, req: Request, res: Response): void {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.query.refresh === "1" || req.query.refresh === "true") clearGliForecastCache(db);
    res.json(buildGliForecastPayload(db));
  } catch (err) {
    fail500(res, err, "forecast", "gli_forecast_error");
  }
}

function handleSnapshot(db: Database.Database, req: Request, res: Response): void {
  res.setHeader("Cache-Control", "no-store");
  const body = req.body as SnapshotRequestBody;
  const horizon = Number(body?.horizon ?? 20);
  if (![1, 5, 20, 63].includes(horizon)) {
    res.status(400).json({ error: "Invalid horizon: expected 1, 5, 20 or 63" });
    return;
  }
  try {
    const result = captureGliForecastSnapshot(db, horizon);
    res.status(result.created ? 201 : 200).json(result);
  } catch (err) {
    fail500(res, err, "snapshot", "gli_snapshot_error");
  }
}

function handleBookAudit(db: Database.Database, _req: Request, res: Response): void {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json(buildGliBookComparison(db));
  } catch (err) {
    fail500(res, err, "book-audit", "gli_book_audit_error");
  }
}

function handleRubBridge(db: Database.Database, req: Request, res: Response): void {
  res.setHeader("Cache-Control", "no-store");
  try {
    const includeRmli = req.query.includeRmli === "1" || req.query.includeRmli === "true";
    res.json(buildGliRubBridgePayload(db, { includeRmli }));
  } catch (err) {
    fail500(res, err, "rub-bridge", "gli_rub_bridge_error");
  }
}

function handleResolveEvents(
  db: Database.Database,
  syncOptions: GliSyncOptions | undefined,
  req: Request,
  res: Response,
): void {
  res.setHeader("Cache-Control", "no-store");
  const body = req.body as ResolveEventsRequestBody;
  if (body?.sync === true) {
    resolveClosedPolymarketEvents(db, syncOptions?.fetcher)
      .then((summary) => res.status(200).json({ mode: "sync", ...summary }))
      .catch((err: unknown) => fail500(res, err, "resolve-events sync", "gli_resolve_events_error"));
    return;
  }
  const author = typeof body?.author === "string" ? body.author.trim() : "";
  const targetDate = typeof body?.targetDate === "string" ? body.targetDate : "";
  const outcome = body?.outcome;
  if (author === "" || author.length > 200 || !ISO_DATE_RE.test(targetDate)
    || (outcome !== 0 && outcome !== 1)) {
    res.status(400).json({ error: "resolve-events: author (≤200), targetDate (YYYY-MM-DD), outcome (0|1) required" });
    return;
  }
  try {
    upsertEventResolution(db, { author, targetDate, outcome: outcome as EventOutcome });
    res.status(200).json({ mode: "manual", saved: true, author, targetDate, outcome });
  } catch (err) {
    fail500(res, err, "resolve-events manual", "gli_resolve_events_error");
  }
}

function handleSyncVintages(
  db: Database.Database,
  syncOptions: GliSyncOptions | undefined,
  req: Request,
  res: Response,
): void {
  res.setHeader("Cache-Control", "no-store");
  const body = req.body as SyncRequestBody;
  refreshGliVintages(db, {
    full: body?.full === true,
    fetcher: syncOptions?.fetcher,
    gapMs: syncOptions?.gapMs,
  })
    .then((result: GliSyncResponse) => {
      clearGliForecastCache(db);
      res.status(200).json(result);
    })
    .catch((err: unknown) => fail500(res, err, "sync-vintages", "gli_sync_vintages_error"));
}

/** Регистрация маршрутов GLI (только провязка; обработчики — выше). */
export function registerGliRoutes(app: Express, db?: Database.Database, syncOptions?: GliSyncOptions): void {
  const database = db ?? getDb();
  app.get("/api/gli/dataset-status", (req, res) => handleDatasetStatus(database, req, res));
  app.get("/api/gli/forecast", (req, res) => handleForecast(database, req, res));
  app.post("/api/gli/snapshot", requireWriteAccess, (req, res) => handleSnapshot(database, req, res));
  app.get("/api/gli/book-audit", (req, res) => handleBookAudit(database, req, res));
  app.get("/api/gli/rub-bridge", (req, res) => handleRubBridge(database, req, res));
  app.post("/api/gli/resolve-events", requireWriteAccess, (req, res) => handleResolveEvents(database, syncOptions, req, res));
  app.post("/api/gli/sync-vintages", requireWriteAccess, (req, res) => handleSyncVintages(database, syncOptions, req, res));
}
