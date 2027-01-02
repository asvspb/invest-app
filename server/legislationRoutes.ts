/**
 * @fileoverview Legislative Watch REST (ТЗ spec-legislative-watch §3).
 * Mutations (POST/DELETE) are gated by `app.use("/api/legislation", requireWriteAccess)`
 * registered in server.ts BEFORE this router; GET stays public.
 */

import type { Express, Request, Response } from "express";
import type Database from "better-sqlite3";
import { getDb } from "./db";
import {
  deleteLegislation,
  getLegislation,
  legislationFreshness,
  listLegislation,
  moscowTodayIso,
  transitionStage,
  upsertLegislation,
} from "./legislation-store";
import {
  LEGAL_CATEGORIES,
  SECTOR_KEYS,
  mapLegislationToImpact,
} from "../src/shared/legislation-rules";
import {
  normalizeTickers,
  validateLegislationInput,
  validateStageTransition,
} from "../src/shared/legislation-validate";
import { LEGAL_STAGES } from "../src/shared/legislation-types";
import type {
  LegislationValidation,
  LegislativeRow,
  LegalStage,
} from "../src/shared/legislation-types";

const bad = (res: Response, error: string): void => {
  res.status(400).json({ error });
};

const notFound = (res: Response): void => {
  res.status(404).json({ error: "legislation record not found" });
};

function idOf(req: Request): number | null {
  const id = Number(req.params.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** `POST` body may carry `id` → update semantics (ТЗ §3, returns 200 on update). */
function validateBody(req: Request): LegislationValidation {
  const raw = req.body;
  if (raw === null || typeof raw !== "object") {
    return { ok: false, error: "тело запроса должно быть JSON-объектом" };
  }
  const body = { ...(raw as Record<string, unknown>) };
  if (body.importance === undefined) body.importance = "";
  return validateLegislationInput(body);
}

function listFilters(
  req: Request,
): { error?: string; stage?: string; sector?: string; ticker?: string } {
  const filters: { stage?: string; sector?: string; ticker?: string } = {};
  const stage = req.query.stage;
  if (typeof stage === "string" && stage !== "") {
    if (!LEGAL_STAGES.includes(stage as LegalStage)) {
      return { error: `unknown stage; allowed: ${LEGAL_STAGES.join(", ")}` };
    }
    filters.stage = stage;
  }
  const sector = req.query.sector;
  if (typeof sector === "string" && sector !== "") {
    if (!SECTOR_KEYS.includes(sector)) {
      return { error: `unknown sector; allowed: ${SECTOR_KEYS.join(", ")}` };
    }
    filters.sector = sector;
  }
  const ticker = req.query.ticker;
  if (typeof ticker === "string" && ticker !== "") {
    const normalized = normalizeTickers(ticker);
    if (normalized === null || normalized.length === 0) {
      return { error: "ticker: недопустимый формат (/^[A-Z0-9._-]{1,20}$/i)" };
    }
    filters.ticker = normalized[0];
  }
  return filters;
}

export function registerLegislationRoutes(app: Express, database = getDb()): void {
  app.get("/api/legislation", (req: Request, res: Response) => {
    const filters = listFilters(req);
    if (filters.error !== undefined) return bad(res, filters.error);
    const items = listLegislation(database, filters).map((item: LegislativeRow) => ({
      ...item,
      impact: mapLegislationToImpact(item),
    }));
    const fresh = legislationFreshness(database, moscowTodayIso());
    res.setHeader("Cache-Control", "no-store");
    res.json({
      items,
      lastUpdatedDays: fresh.lastUpdatedDays,
      staleData: fresh.staleData,
      categories: LEGAL_CATEGORIES,
    });
  });

  app.get("/api/legislation/:id", (req: Request, res: Response) => {
    const id = idOf(req);
    if (id === null) return bad(res, "id must be a positive integer");
    const found = getLegislation(database, id);
    if (!found) return notFound(res);
    res.setHeader("Cache-Control", "no-store");
    res.json(found);
  });

  app.post("/api/legislation", (req: Request, res: Response) => {
    const validated = validateBody(req);
    if (!validated.ok) return bad(res, validated.error);
    const rawId = req.body?.id;
    if (rawId !== undefined
      && (typeof rawId !== "number" || !Number.isInteger(rawId) || rawId <= 0)) {
      return bad(res, "id must be a positive integer");
    }
    const updateId = typeof rawId === "number" ? rawId : undefined;
    try {
      const result = upsertLegislation(database, validated.value, updateId);
      res.status(updateId !== undefined ? 200 : 201).json(result);
    } catch (err) {
      if ((err as Error).message === "not_found") return notFound(res);
      console.error("Legislation upsert failed:", (err as Error).message);
      res.status(500).json({ error: "legislation upsert failed" });
    }
  });

  app.post("/api/legislation/:id/stage", (req: Request, res: Response) => {
    const id = idOf(req);
    if (id === null) return bad(res, "id must be a positive integer");
    const body: Record<string, unknown> = (req.body ?? {}) as Record<string, unknown>;
    if (Array.isArray(body)) {
      return bad(res, "тело запроса должно быть JSON-объектом");
    }
    const found = getLegislation(database, id);
    if (!found) return notFound(res);
    const validated = validateStageTransition(body, found.item);
    if (!validated.ok) return bad(res, validated.error);
    const rawNote = body.note;
    const note = typeof rawNote === "string" && rawNote.trim() !== "" ? rawNote.trim() : null;
    const result = transitionStage(database, id, validated.value, note);
    if (!result) return notFound(res);
    res.json(result);
  });

  app.delete("/api/legislation/:id", (req: Request, res: Response) => {
    const id = idOf(req);
    if (id === null) return bad(res, "id must be a positive integer");
    if (!deleteLegislation(database, id)) return notFound(res);
    res.status(204).end();
  });
}
