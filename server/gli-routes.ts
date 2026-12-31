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

interface SyncRequestBody {
  full?: unknown;
}

interface SnapshotRequestBody {
  horizon?: unknown;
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
