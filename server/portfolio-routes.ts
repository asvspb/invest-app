/**
 * @fileoverview REST for the portfolio ledger (spec-portfolio-iter2 §6).
 * Writes are already protected by requireWriteAccess mounted on /api/portfolio.
 */

import type { Express, Request, Response } from "express";
import { getDb } from "./db";
import { isRecord } from "./http";
import { attachPolicyMacroPassport, captureMacroPassport } from "./macro-passport";
import { loadPolicyHistory, validatePolicyForActivation } from "./portfolio-policy-guard";
import {
  StoreError,
  activatePolicy,
  approvePolicy,
  closeLot,
  createLot,
  createTransaction,
  listLots,
  listPolicies,
  listTransactions,
  updateLot,
  type LotInput,
  type LotPatch,
  type PolicyInput,
  type TransactionInput,
} from "./portfolio-store";

function sendError(res: Response, error: unknown): void {
  if (error instanceof StoreError) {
    res.status(error.status).json(
      error.details === undefined
        ? { error: error.message }
        : { error: error.message, details: error.details },
    );
    return;
  }
  console.error("portfolio route failed", (error as Error).message);
  res.status(500).json({ error: "storage_error" });
}

function bodyOf(req: Request): Record<string, unknown> {
  if (!isRecord(req.body)) throw new StoreError(400, "body must be a JSON object");
  return req.body;
}

const num = (value: unknown): number | undefined => (
  typeof value === "number" ? value : value === undefined || value === null ? undefined : Number(value)
);
const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

function nullableString(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new StoreError(400, `${field} must be a string or null`);
  return value;
}

function policyInput(body: Record<string, unknown>): PolicyInput {
  return {
    versionLabel: str(body.versionLabel) ?? "",
    asOfDate: str(body.asOfDate) ?? "",
    anchorKeyRate: num(body.anchorKeyRate) ?? Number.NaN,
    dStop: num(body.dStop) ?? Number.NaN,
    dBuffer: num(body.dBuffer) ?? Number.NaN,
    profile: body.profile,
    weights: body.weights,
    gates: body.gates,
    notes: str(body.notes) ?? null,
  };
}

function lotInput(body: Record<string, unknown>): LotInput {
  return {
    accountType: str(body.accountType) ?? "",
    assetClass: str(body.assetClass) ?? "",
    secid: str(body.secid) ?? "",
    title: str(body.title) ?? "",
    quantity: num(body.quantity) ?? Number.NaN,
    avgBuyPrice: num(body.avgBuyPrice) ?? Number.NaN,
    faceValue: num(body.faceValue) ?? null,
    buyDate: str(body.buyDate) ?? "",
    maturityDate: str(body.maturityDate) ?? null,
    offerDate: str(body.offerDate) ?? null,
    issuer: str(body.issuer) ?? null,
    notes: str(body.notes) ?? null,
  };
}

function transactionInput(body: Record<string, unknown>): TransactionInput {
  return {
    lotId: num(body.lotId) ?? null,
    kind: str(body.kind) ?? "",
    accountType: str(body.accountType) ?? "",
    secid: str(body.secid) ?? "",
    quantity: num(body.quantity) ?? Number.NaN,
    amountRub: num(body.amountRub) ?? Number.NaN,
    taxRub: num(body.taxRub) ?? 0,
    feeRub: num(body.feeRub) ?? 0,
    policyVersionId: num(body.policyVersionId) ?? null,
    reason: str(body.reason) ?? null,
  };
}

function lotIdOf(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new StoreError(400, "invalid lot id");
  return id;
}

/** Strict numeric path-id validation: digits only, no signs, no fractions. */
function parsePositiveId(req: Request, label: string): number {
  const raw = String(req.params.id ?? "");
  if (!/^\d+$/.test(raw)) throw new StoreError(400, `invalid ${label} id`);
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) throw new StoreError(400, `invalid ${label} id`);
  return id;
}

export function registerPortfolioRoutes(app: Express): void {
  app.get("/api/portfolio/policies", (_req: Request, res: Response) => {
    try {
      res.json({ policies: listPolicies(getDb()) });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/portfolio/policies", (req: Request, res: Response) => {
    try {
      const input = policyInput(bodyOf(req));
      const report = validatePolicyForActivation({
        weights: input.weights,
        profile: input.profile,
        anchorKeyRate: input.anchorKeyRate,
        dStop: input.dStop,
        dBuffer: input.dBuffer,
        history: loadPolicyHistory(),
      });
      const policy = approvePolicy(getDb(), { ...input, gates: report });
      // Best-effort паспорт макро-среды: отказ не роняет утверждение политики.
      let saved = policy;
      try {
        saved = attachPolicyMacroPassport(getDb(), policy.id, captureMacroPassport(getDb()));
      } catch (passportError) {
        console.warn("macro passport capture failed:", (passportError as Error).message);
      }
      res.status(201).json({ policy: saved });
    } catch (error) {
      sendError(res, error);
    }
  });

  // PATCH .../activate has no body: bodyOf(req) is intentionally not called here.
  app.patch("/api/portfolio/policies/:id/activate", (req: Request, res: Response) => {
    try {
      const db = getDb();
      const policyId = parsePositiveId(req, "policy");
      const target = listPolicies(db).find((row) => row.id === policyId);
      if (!target) throw new StoreError(404, "policy not found");
      const parsePolicyJson = (raw: string, field: string): unknown => {
        try {
          return JSON.parse(raw);
        } catch {
          throw new StoreError(422, `corrupt_policy_json: ${field}`);
        }
      };
      const report = validatePolicyForActivation({
        weights: parsePolicyJson(target.weights_json, "weights_json"),
        profile: parsePolicyJson(target.profile_json, "profile_json"),
        anchorKeyRate: target.anchor_key_rate,
        dStop: target.d_stop,
        dBuffer: target.d_buffer,
        history: loadPolicyHistory(),
      });
      db.prepare("UPDATE policy_versions SET gates_json = ? WHERE id = ?")
        .run(JSON.stringify(report), policyId);
      res.json(activatePolicy(db, policyId));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/portfolio/lots", (req: Request, res: Response) => {
    try {
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      res.json({ lots: listLots(getDb(), status) });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/portfolio/lots", (req: Request, res: Response) => {
    try {
      res.status(201).json({ lot: createLot(getDb(), lotInput(bodyOf(req))) });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.patch("/api/portfolio/lots/:id", (req: Request, res: Response) => {
    try {
      const body = bodyOf(req);
      const patch: LotPatch = {};
      if ("notes" in body) patch.notes = nullableString(body.notes, "notes");
      if ("maturityDate" in body) patch.maturityDate = nullableString(body.maturityDate, "maturityDate");
      if ("offerDate" in body) patch.offerDate = nullableString(body.offerDate, "offerDate");
      if ("status" in body) {
        if (body.status !== "closed") throw new StoreError(400, "status can only be set to closed");
        patch.status = "closed";
      }
      const lot = updateLot(getDb(), lotIdOf(req), patch);
      res.json({ lot });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.delete("/api/portfolio/lots/:id", (req: Request, res: Response) => {
    try {
      const reason = typeof req.query.reason === "string" ? req.query.reason : null;
      res.json({ lot: closeLot(getDb(), lotIdOf(req), reason) });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/portfolio/transactions", (req: Request, res: Response) => {
    try {
      const limit = Number(req.query.limit);
      res.json({
        transactions: listTransactions(getDb(), Number.isFinite(limit) && limit > 0 ? limit : 200),
      });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/portfolio/transactions", (req: Request, res: Response) => {
    try {
      res.status(201).json({ transaction: createTransaction(getDb(), transactionInput(bodyOf(req))) });
    } catch (error) {
      sendError(res, error);
    }
  });
}
