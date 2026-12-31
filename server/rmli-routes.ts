/**
 * @fileoverview REST API RMLI: открытые read-only статус витрины и прогноз
 * (GET /api/rmli/dataset-status, GET /api/rmli/forecast) и защищённый
 * requireWriteAccess импорт Point-in-Time винтажей (DATA_TOKEN / сессия /
 * loopback). docs/ai/spec-rmli-stage1.md §3.3, docs/ai/spec-rmli-stage2.md §3.3.
 */

import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import { RMLI_DISCLAIMER_RU, type VintageObservation } from "../src/shared/rmli-types";
import { getDb } from "./db";
import { requireWriteAccess } from "./write-access";
import { buildRmliDatasetStatus } from "./rmli-dataset";
import { buildRmliForecastPayload, clearRmliForecastCache } from "./rmli-forecast";
import { captureRmliForecastSnapshot, isRmliSnapshotHorizon } from "./rmli-snapshot";
import { listVintageCoverage, upsertVintageBatch } from "./rmli-schema";
import { clearGliForecastCache } from "./gli-forecast";
import { refreshRmliIssSeries, type RmliIssSyncOptions } from "./rmli-iss-sync";

interface SnapshotRequestBody {
  horizon?: unknown;
}

/**
 * Лимит батча импорта винтажей одним POST-запросом: согласован с глобальным
 * express.json() 100 KB (server/server.ts) — 400 строк ≈ 65–75 KB JSON,
 * поднимать глобальный лимит не требуется (P2-1 ревью R1).
 */
const MAX_VINTAGE_BATCH = 400;

/**
 * 17 рядов контура GLI (docs/ai/spec-gli-stage1.md §3.1): FRED Public CSV (11),
 * CFTC Socrata (3), ручные/квартальные винтажи золота (3 — поддержка Этапа G2+).
 */
export const GLI_VINTAGE_SERIES_IDS: readonly string[] = [
  // FRED (11): дневные + недельные балансы ФРС H.4.1.
  "fred_dfii10",
  "fred_t10yie",
  "fred_dgs2",
  "fred_dgs10",
  "fred_vixcls",
  "fred_sofr",
  "fred_walcl",
  "fred_wtregen",
  "fred_rrpontsyd",
  "fred_dexchus",
  "fred_dexjpus",
  // CFTC Disaggregated Futures, контракт золота 088691.
  "cftc_gold_oi",
  "cftc_gold_mm_net",
  "cftc_gold_prod_net",
  // Ручные/квартальные винтажи золота (Этап G2+).
  "wgc_cb_tonnes",
  "gld_holdings_tonnes",
  "sge_premium_usd",
];

/** Белый список винтажных рядов, разрешённых к записи (месячные макропубликации). */
const ALLOWED_VINTAGE_SERIES_IDS: readonly string[] = [
  "m2x_yoy",
  "infl_exp_pop",
  "fx_exporter_sales",
  "urals_usd",
  "breakeven_5y",
  "corp_gspread_pp",
  // Опциональные макро-винтажи R4 (docs/plan-rmli.md §4.3).
  "cpi_weekly",
  "cpi_saar",
  "corp_price_exp",
  "cbr_bci",
  "minfin_fx_ops",
  "oil_gas_rev",
  "budget_deficit",
  "ofz_auctions",
  "credit_impulse_corp",
  "credit_impulse_ret",
  "bank_liquidity",
  "dep_top10_cbr",
  "npl_share",
  // Контур GLI (docs/ai/spec-gli-stage1.md §3.1).
  ...GLI_VINTAGE_SERIES_IDS,
];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
/** Дата YYYY-MM-DD или полный валидный ISO-timestamp (P3-1: "2026-11-15xyz" отвергается). */
function isValidAvailableAt(value: string): boolean {
  if (ISO_DATE_RE.test(value)) return true;
  return ISO_TS_RE.test(value) && !Number.isNaN(Date.parse(value));
}

/** Валидация одной записи; строка — причина отказа, null — запись корректна. */
export function validateVintageRow(row: VintageObservation): string | null {
  if (!ALLOWED_VINTAGE_SERIES_IDS.includes(row.seriesId)) return `series_id=${row.seriesId} вне белого списка`;
  if (!ISO_DATE_RE.test(row.obsDate) || !ISO_DATE_RE.test(row.pubDate)) return "obs_date/pub_date не YYYY-MM-DD";
  if (!isValidAvailableAt(row.availableAt)) return "available_at не валидный ISO-дата/timestamp";
  if (row.availableAt.slice(0, 10) < row.obsDate) return "available_at раньше obs_date";
  if (!Number.isFinite(row.value)) return "value не конечное число";
  if (!Number.isInteger(row.revisionSeq) || row.revisionSeq < 0) return "revision_seq не целое >= 0";
  return null;
}

interface VintageRequestBody {
  items?: unknown;
}

function parseVintageItems(raw: unknown): { items: VintageObservation[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: "items должен быть массивом" };
  if (raw.length === 0) return { error: "items пуст" };
  if (raw.length > MAX_VINTAGE_BATCH) {
    return { error: `превышен лимит батча ${MAX_VINTAGE_BATCH}` };
  }
  const items: VintageObservation[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i] as Partial<VintageObservation> | null;
    if (typeof entry !== "object" || entry === null) return { error: `items[${i}] не объект` };
    const candidate: VintageObservation = {
      seriesId: String(entry.seriesId ?? ""),
      obsDate: String(entry.obsDate ?? ""),
      pubDate: String(entry.pubDate ?? ""),
      availableAt: String(entry.availableAt ?? ""),
      revisionSeq: Number(entry.revisionSeq ?? 0),
      value: Number(entry.value),
      source: String(entry.source ?? "manual_import"),
    };
    const reason = validateVintageRow(candidate);
    if (reason !== null) return { error: `items[${i}]: ${reason}` };
    items.push(candidate);
  }
  return { items };
}

/** GET /api/rmli/dataset-status + POST /api/rmli/vintage (requireWriteAccess). */
export function registerRmliRoutes(
  app: Express,
  db?: Database.Database,
  syncOptions?: RmliIssSyncOptions,
): void {
  const database = db ?? getDb();

  app.get("/api/rmli/dataset-status", (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const status = buildRmliDatasetStatus(database);
      res.json({ ...status, disclaimer: RMLI_DISCLAIMER_RU, vintage: listVintageCoverage(database) });
    } catch (err) {
      console.error("rmli dataset-status failed:", (err as Error).message);
      res.status(500).json({ error: "rmli_dataset_error" });
    }
  });

  app.get("/api/rmli/forecast", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      // ?refresh=1|true — сброс кэша прогноза (UI «Обновить» после внешних правок).
      if (req.query.refresh === "1" || req.query.refresh === "true") clearRmliForecastCache(database);
      res.json(buildRmliForecastPayload(database));
    } catch (err) {
      console.error("rmli forecast failed:", (err as Error).message);
      res.status(500).json({ error: "rmli_forecast_error" });
    }
  });

  app.post("/api/rmli/vintage", requireWriteAccess, (req: Request, res: Response) => {
    const body = req.body as VintageRequestBody;
    const parsed = parseVintageItems(body?.items);
    if ("error" in parsed) {
      res.status(400).json({ error: "rmli_vintage_invalid", reason: parsed.error });
      return;
    }
    try {
      upsertVintageBatch(database, parsed.items); clearRmliForecastCache(database); clearGliForecastCache(database);
      res.status(201).json({ upserted: parsed.items.length });
    } catch (err) {
      console.error("rmli vintage upsert failed:", (err as Error).message);
      res.status(500).json({ error: "rmli_vintage_error" });
    }
  });

  // Еженедельный снимок RMLI в Книгу прогнозов: 201 при создании, 200 — no-op недели.
  app.post("/api/rmli/snapshot", requireWriteAccess, (req: Request, res: Response) => {
    const body = req.body as SnapshotRequestBody;
    const horizon = body?.horizon ?? 63;
    if (!isRmliSnapshotHorizon(horizon)) {
      res.status(400).json({ error: "Invalid horizon: expected 21, 63 or 126" });
      return;
    }
    try {
      const result = captureRmliForecastSnapshot(database, horizon);
      res.setHeader("Cache-Control", "no-store");
      res.status(result.createdCount > 0 ? 201 : 200).json(result);
    } catch (err) {
      console.error("rmli snapshot failed:", (err as Error).message);
      res.status(500).json({ error: "rmli_snapshot_error" });
    }
  });

  // Синхронизация MOEX ISS (RUSFARCNY/RVI/IMOEXF/YIELD): requireWriteAccess строго первым.
  app.post("/api/rmli/sync-iss", requireWriteAccess, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const body = req.body as { full?: unknown };
    refreshRmliIssSeries(database, { full: body?.full === true, fetcher: syncOptions?.fetcher })
      .then((result) => {
        clearRmliForecastCache(database);
        res.status(200).json(result);
      })
      .catch((err: unknown) => {
        console.error("rmli sync-iss failed:", (err as Error).message);
        res.status(500).json({ error: "rmli_sync_iss_error" });
      });
  });
}
