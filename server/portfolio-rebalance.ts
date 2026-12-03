/**
 * @fileoverview Rebalance planner routes (iteration 3b, §4).
 * GET is strictly read-only; POST confirms a plan and writes lots/transactions
 * in one SQLite transaction. No automatic trading.
 */

import crypto from "node:crypto";
import type { Express, Request, Response } from "express";
import { getDb } from "./db";
import { isRecord } from "./http";
import { StoreError } from "./portfolio-errors";
import { listLots, listPolicies } from "./portfolio-store";
import { getValuation } from "./portfolio-valuation";
import { readHistoryRows } from "./market-history";
import { assembleHistoryMatrix, buildPresetFallback } from "./history-matrix";
import { buildRebalancePlan, type RebalanceOrder } from "../src/shared/portfolio-rebalance";
import { ASSET_ORDER } from "../src/shared/advisor-portfolio";
import { runGates } from "../src/shared/portfolio-gates-run";
import type { AssetClassId } from "../src/shared/advisor-types";
import type { RiskProfileInput } from "../src/shared/portfolio-types";

const PLAN_DISCLAIMER_RU =
  "План — предложение для человека, а не рекомендация и не исполнение. "
  + "Налоги оценочные (TD-17); решение и подтверждение за владельцем.";

function mskToday(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

function sendError(res: Response, error: unknown): void {
  if (error instanceof StoreError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  console.error("rebalance route failed", (error as Error).message);
  res.status(500).json({ error: "rebalance_failed" });
}

function activePolicy() {
  return listPolicies(getDb()).find((row) => row.is_active === 1) ?? null;
}

function calendarDue(approvedAt: string): boolean {
  const approved = Date.parse(approvedAt);
  if (!Number.isFinite(approved)) return false;
  return Date.now() - approved >= 180 * 86_400_000;
}

function parseWeights(json: string): Record<AssetClassId, number> {
  const parsed = JSON.parse(json) as Record<string, number>;
  const weights = Object.fromEntries(ASSET_ORDER.map((id) => [id, parsed[id] ?? 0])) as Record<AssetClassId, number>;
  return weights;
}

function planOrder(value: unknown): RebalanceOrder {
  if (!isRecord(value)) throw new StoreError(400, "order must be an object");
  const side = value.side;
  if (side !== "buy" && side !== "sell") throw new StoreError(400, "order.side must be buy or sell");
  const assetClass = typeof value.assetClass === "string" ? value.assetClass : "";
  if (!(ASSET_ORDER as readonly string[]).includes(assetClass)) {
    throw new StoreError(400, `order.assetClass must be one of: ${ASSET_ORDER.join(", ")}`);
  }
  const amountRub = Number(value.amountRub);
  if (!Number.isFinite(amountRub) || amountRub <= 0) throw new StoreError(400, "order.amountRub must be positive");
  const quantity = Number(value.quantity);
  if (!Number.isFinite(quantity) || quantity < 0) throw new StoreError(400, "order.quantity must be non-negative");
  if (side === "sell" && quantity <= 0) throw new StoreError(400, "sell order requires quantity");
  const lotId = value.lotId === null || value.lotId === undefined ? null : Number(value.lotId);
  if (side === "sell" && (!Number.isInteger(lotId) || (lotId ?? 0) <= 0)) {
    throw new StoreError(400, "sell order requires lotId");
  }
  return {
    lotId,
    accountType: value.accountType === "IIS3" || value.accountType === "DEPOSIT" ? value.accountType : "BROKER",
    assetClass: assetClass as AssetClassId,
    secid: typeof value.secid === "string" ? value.secid : "",
    side,
    quantity,
    amountRub,
    estimatedTaxRub: Number(value.estimatedTaxRub) || 0,
    feeRub: Number(value.feeRub) || 0,
    reason: "drift",
    warnings: [],
  };
}

export function registerPortfolioRebalanceRoutes(app: Express): void {
  app.get("/api/portfolio/rebalance-plan", async (_req: Request, res: Response) => {
    try {
      const policy = activePolicy();
      if (!policy) {
        res.status(409).json({ error: "no_active_policy" });
        return;
      }
      const valuation = await getValuation(false);
      const weights = parseWeights(policy.weights_json);
      const profile = JSON.parse(policy.profile_json) as RiskProfileInput;
      const lots = listLots(getDb(), "open").map((lot) => ({
        id: lot.id,
        accountType: lot.account_type as "IIS3" | "BROKER" | "DEPOSIT",
        assetClass: lot.asset_class as AssetClassId,
        secid: lot.secid,
        quantity: lot.quantity,
        avgBuyPrice: lot.avg_buy_price,
        priceRub: valuation.lots.find((item) => item.lotId === lot.id)?.priceRub ?? lot.avg_buy_price,
        buyDate: lot.buy_date,
      }));
      const currentWeights = Object.fromEntries(
        Object.entries(valuation.byClass).map(([id, entry]) => [id, entry.share]),
      ) as Record<AssetClassId, number>;
      const plan = buildRebalancePlan({
        asOfDate: mskToday(),
        totalValueRub: valuation.totals.marketValueRub,
        currentWeights,
        targetWeights: weights,
        lots,
        cashRub: 0,
        calendarDue: calendarDue(policy.approved_at),
      });
      const history = assembleHistoryMatrix(readHistoryRows(), buildPresetFallback(), {
        today: mskToday(),
        days: 1250,
      });
      const gatesAfter = runGates({
        mode: "express",
        weights: plan.after,
        profile,
        keyRatePercent: policy.anchor_key_rate,
        history,
      });
      res.json({
        planId: crypto.randomUUID(),
        policyVersionId: policy.id,
        ...plan,
        gatesAfter: gatesAfter.report,
        disclaimerRu: PLAN_DISCLAIMER_RU,
      });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/portfolio/rebalance/confirm", async (req: Request, res: Response) => {
    try {
      if (!isRecord(req.body)) throw new StoreError(400, "body must be a JSON object");
      const planId = typeof req.body.planId === "string" ? req.body.planId.trim() : "";
      if (!planId) throw new StoreError(400, "planId is required");
      const policyVersionId = Number(req.body.policyVersionId);
      if (!Number.isInteger(policyVersionId)) throw new StoreError(400, "policyVersionId is required");
      if (!Array.isArray(req.body.orders)) throw new StoreError(400, "orders must be an array");
      const orders = req.body.orders.map(planOrder);
      const policy = activePolicy();
      if (!policy || policy.id !== policyVersionId) {
        throw new StoreError(409, "policy changed since the plan was built");
      }
      const db = getDb();
      const valuation = await getValuation(false);
      const openLots = listLots(db, "open");
      const representativeByClass = new Map<string, { secid: string; priceRub: number }>();
      for (const lot of openLots) {
        if (representativeByClass.has(lot.asset_class)) continue;
        const priced = valuation.lots.find((item) => item.lotId === lot.id);
        representativeByClass.set(lot.asset_class, {
          secid: lot.secid,
          priceRub: priced?.priceRub ?? lot.avg_buy_price,
        });
      }
      const confirm = db.transaction((): void => {
        const duplicate = db.prepare("SELECT plan_id FROM rebalance_confirmations WHERE plan_id = ?").get(planId);
        if (duplicate) throw new StoreError(409, "plan already confirmed");
        const now = new Date().toISOString();
        for (const order of orders) {
          if (order.side === "sell") {
            const lot = db.prepare("SELECT * FROM portfolio_lots WHERE id = ?")
              .get(order.lotId) as { id: number; quantity: number; status: string; account_type: string; secid: string } | undefined;
            if (!lot) throw new StoreError(404, `lot ${order.lotId} not found`);
            if (lot.status !== "open") throw new StoreError(409, `lot ${order.lotId} is closed`);
            if (order.quantity > lot.quantity + 1e-9) {
              throw new StoreError(400, `sell quantity exceeds lot ${order.lotId}`);
            }
            const left = Math.max(0, lot.quantity - order.quantity);
            db.prepare("UPDATE portfolio_lots SET quantity = ?, status = ? WHERE id = ?")
              .run(left, left <= 1e-9 ? "closed" : "open", order.lotId);
          }
          db.prepare(
            "INSERT INTO portfolio_transactions (lot_id, ts, kind, account_type, secid, quantity,"
            + " amount_rub, tax_rub, fee_rub, policy_version_id, reason)"
            + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rebalance')",
          ).run(
            order.lotId, now, order.side, order.accountType, order.secid, order.quantity,
            order.amountRub, order.estimatedTaxRub, order.feeRub, policyVersionId,
          );
          if (order.side === "buy") {
            const representative = representativeByClass.get(order.assetClass);
            if (representative) {
              const quantity = order.amountRub / Math.max(1e-9, representative.priceRub);
              db.prepare(
                "INSERT INTO portfolio_lots (account_type, asset_class, secid, title, quantity,"
                + " avg_buy_price, buy_date, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'open')",
              ).run(
                order.accountType, order.assetClass, representative.secid,
                `Ребаланс: ${order.assetClass}`, quantity, representative.priceRub, mskToday(),
              );
            }
          }
        }
        db.prepare(
          "INSERT INTO rebalance_confirmations (plan_id, policy_version_id, confirmed_at) VALUES (?, ?, ?)",
        ).run(planId, policyVersionId, now);
      });
      confirm();
      res.json({ confirmed: true, planId });
    } catch (error) {
      sendError(res, error);
    }
  });
}
