/**
 * @fileoverview REST API GLI (docs/ai/spec-gli-stage1.md §3.3): открытое чтение
 * статуса датасета золота (GET /api/gli/dataset-status, no-store) и защищённый
 * requireWriteAccess инкрементальный синк винтажей FRED/CFTC
 * (POST /api/gli/sync-vintages). 0 записей в chart_candles_daily (TD-49).
 */

import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import { GLI_DISCLAIMER_RU } from "../src/shared/gli-types";
import { getDb } from "./db";
import { requireWriteAccess } from "./write-access";
import { buildGliDatasetStatus } from "./gli-dataset";
import { refreshGliVintages, type GliSyncOptions } from "./gli-fred-cftc";

interface SyncRequestBody {
  full?: unknown;
}

interface GliSyncResponse {
  synced: Record<string, number>;
  failed: string[];
}

/** GET /api/gli/dataset-status: публичное чтение локального датасета золота. */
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
        res.status(200).json(result);
      })
      .catch((err: unknown) => {
        console.error("gli sync-vintages failed:", (err as Error).message);
        res.status(500).json({ error: "gli_sync_vintages_error" });
      });
  });
}
