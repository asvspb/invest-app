/**
 * @fileoverview REST API GLI (docs/ai/spec-gli-stage1.md §3.3, stage2 §3.2):
 * открытые чтения статуса датасета и кэшированного прогноза (no-store),
 * защищённый requireWriteAccess синк винтажей FRED/CFTC с инвалидацией кэша.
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
import { resolveClosedPolymarketEvents, upsertEventResolution } from "./polymarket-resolve";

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

/** Маршруты GLI: dataset-status, forecast (кэш), sync-vintages (write). */
export function registerGliRoutes(app: Express, db?: Database.Database, syncOptions?: GliSyncOptions): void {
  const database = db ?? getDb();

  app.get("/api/gli/dataset-status", (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const status = buildGliDatasetStatus(database);
      res.json({ ...status, disclaimer: GLI_DISCLAIMER_RU });
    } catch (err) {
      console.error("gli dataset-status failed:", (err as Error).message);
      res.status(500).json({ error: "gli_dataset_error" });
    }
  });

  // Кэшированный прогноз ансамбля: ?refresh=1|true сбрасывает WeakMap-кэш.
  app.get("/api/gli/forecast", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      if (req.query.refresh === "1" || req.query.refresh === "true") clearGliForecastCache(database);
      res.json(buildGliForecastPayload(database));
    } catch (err) {
      console.error("gli forecast failed:", (err as Error).message);
      res.status(500).json({ error: "gli_forecast_error" });
    }
  });

  // Еженедельный снимок gli_v1 в Книгу прогнозов (requireWriteAccess первым).
  app.post("/api/gli/snapshot", requireWriteAccess, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const body = req.body as SnapshotRequestBody;
    const horizon = body?.horizon ?? 20;
    if (![1, 5, 20, 63].includes(Number(horizon))) {
      res.status(400).json({ error: "Invalid horizon: expected 1, 5, 20 or 63" });
      return;
    }
    try {
      const result = captureGliForecastSnapshot(database, Number(horizon));
      res.status(result.created ? 201 : 200).json(result);
    } catch (err) {
      console.error("gli snapshot failed:", (err as Error).message);
      res.status(500).json({ error: "gli_snapshot_error" });
    }
  });

  // Аудит Книги прогнозов по золоту: gli_v1 vs Polymarket/WGC (открытое чтение).
  app.get("/api/gli/book-audit", (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      res.json(buildGliBookComparison(database));
    } catch (err) {
      console.error("gli book-audit failed:", (err as Error).message);
      res.status(500).json({ error: "gli_book_audit_error" });
    }
  });

  // G4: мост XAU/USD → XAU/RUB (FX RMLI — peek кэша; includeRmli=1 — холодный расчёт).
  app.get("/api/gli/rub-bridge", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const includeRmli = req.query.includeRmli === "1" || req.query.includeRmli === "true";
      res.json(buildGliRubBridgePayload(database, { includeRmli }));
    } catch (err) {
      console.error("gli rub-bridge failed:", (err as Error).message);
      res.status(500).json({ error: "gli_rub_bridge_error" });
    }
  });

  // G4: резолюция event-контрактов Polymarket (requireWriteAccess первым).
  app.post("/api/gli/resolve-events", requireWriteAccess, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const body = req.body as ResolveEventsRequestBody;
    if (body?.sync === true) {
      resolveClosedPolymarketEvents(database)
        .then((summary) => res.status(200).json({ mode: "sync", ...summary }))
        .catch((err: unknown) => {
          console.error("gli resolve-events sync failed:", (err as Error).message);
          res.status(500).json({ error: "gli_resolve_events_error" });
        });
      return;
    }
    const author = typeof body?.author === "string" ? body.author.trim() : "";
    const targetDate = typeof body?.targetDate === "string" ? body.targetDate : "";
    const outcome = Number(body?.outcome);
    const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
    if (author === "" || author.length > 200 || !ISO_DATE_RE.test(targetDate)
      || (outcome !== 0 && outcome !== 1)) {
      res.status(400).json({ error: "resolve-events: author (≤200), targetDate (YYYY-MM-DD), outcome (0|1) required" });
      return;
    }
    try {
      upsertEventResolution(database, { author, targetDate, outcome });
      res.status(200).json({ mode: "manual", saved: true, author, targetDate, outcome });
    } catch (err) {
      console.error("gli resolve-events manual failed:", (err as Error).message);
      res.status(500).json({ error: "gli_resolve_events_error" });
    }
  });

  // Синк винтажей FRED/CFTC: requireWriteAccess строго первым middleware.
  app.post("/api/gli/sync-vintages", requireWriteAccess, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const body = req.body as SyncRequestBody;
    refreshGliVintages(database, {
      full: body?.full === true,
      fetcher: syncOptions?.fetcher,
      gapMs: syncOptions?.gapMs,
    })
      .then((result: GliSyncResponse) => {
        clearGliForecastCache(database);
        res.status(200).json(result);
      })
      .catch((err: unknown) => {
        console.error("gli sync-vintages failed:", (err as Error).message);
        res.status(500).json({ error: "gli_sync_vintages_error" });
      });
  });
}
