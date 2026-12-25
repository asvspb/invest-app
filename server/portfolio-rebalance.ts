/**
 * @fileoverview Rebalance planner routes (iteration 3b, §4).
 * GET is strictly read-only; POST confirms a plan and writes lots/transactions
 * in one SQLite transaction. No automatic trading.
 */

import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import { getDb } from "./db";
import { isRecord } from "./http";
import { StoreError } from "./portfolio-errors";
import {
  computeLotsHash,
  deletePlanSnapshot,
  newPlanId,
  savePlanSnapshot,
  verifyPlanForConfirm,
} from "./portfolio-plan-cache";
import {
  calendarDue,
  defaultBasketClasses,
  defaultBaskets,
  mskToday,
  parseCashRub,
  parseWeights,
  planOrder,
  representativesFor,
  type Representative,
} from "./portfolio-rebalance-inputs";
import {
  resolveBuyOrdersToBasket,
  resolveBaskets,
  type Basket,
} from "../src/shared/portfolio-rebalance-basket";
import { listLots, listPolicies } from "./portfolio-store";
import { getValuation } from "./portfolio-valuation";
import { readHistoryRows } from "./market-history";
import { assembleHistoryMatrix, buildPresetFallback } from "./history-matrix";
import {
  buildRebalancePlan,
  type RebalanceOrder,
  type RebalancePlanCore,
} from "../src/shared/portfolio-rebalance";
import { ASSET_ORDER } from "../src/shared/advisor-portfolio";
import { runGates } from "../src/shared/portfolio-gates-run";
import {
  buildRebalanceResponse,
  confirmRebalance,
  type ConfirmInput,
  type PlanRouteContext,
} from "./portfolio-rebalance-confirm";

export { confirmRebalance, type ConfirmInput } from "./portfolio-rebalance-confirm";
export type { Representative } from "./portfolio-rebalance-confirm";
import type { AssetClassId } from "../src/shared/advisor-types";
import type { RiskProfileInput } from "../src/shared/portfolio-types";

const PLAN_DISCLAIMER_RU =
  "План — предложение для человека, а не рекомендация и не исполнение. "
  + "Налоги оценочные (TD-17); решение и подтверждение за владельцем.";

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

export function registerPortfolioRebalanceRoutes(app: Express): void {
  app.get("/api/portfolio/rebalance-plan", async (req: Request, res: Response) => {
    try {
      const cashRub = parseCashRub(req.query.cashRub);
      const policy = activePolicy();
      if (!policy) {
        res.status(409).json({ error: "no_active_policy" });
        return;
      }
      const valuation = await getValuation(false);
      const rawLots = listLots(getDb(), "open");
      const ctx: PlanRouteContext = {
        db: getDb(),
        policy,
        profile: JSON.parse(policy.profile_json) as RiskProfileInput,
        rawLots,
        cashRub,
        marketValueRub: valuation.totals.marketValueRub,
        byClass: valuation.byClass,
        lots: rawLots.map((lot) => ({
          id: lot.id,
          accountType: lot.account_type as "IIS3" | "BROKER" | "DEPOSIT",
          assetClass: lot.asset_class as AssetClassId,
          secid: lot.secid,
          quantity: lot.quantity,
          avgBuyPrice: lot.avg_buy_price,
          priceRub: valuation.lots.find((item) => item.lotId === lot.id)?.priceRub ?? lot.avg_buy_price,
          buyDate: lot.buy_date,
        })),
      };
      res.json(await buildRebalanceResponse(ctx));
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
      if (req.body.orders !== undefined && !Array.isArray(req.body.orders)) {
        throw new StoreError(400, "orders must be an array");
      }
      const clientOrders = Array.isArray(req.body.orders)
        ? req.body.orders.map(planOrder)
        : undefined;
      const db = getDb();
      const rawLots = listLots(db, "open");
      const active = activePolicy();
      const orders = verifyPlanForConfirm({
        planId,
        policyVersionId,
        clientOrders,
        activePolicyVersionId: active?.id ?? null,
        lotsHash: active ? computeLotsHash(rawLots, active.id) : "",
      });
      const valuation = await getValuation(false);
      const representatives = await representativesFor(rawLots, valuation);
      confirmRebalance(db, {
        planId, policyVersionId, orders, representatives, today: mskToday(),
      });
      deletePlanSnapshot(planId);
      res.json({ confirmed: true, planId });
    } catch (error) {
      sendError(res, error);
    }
  });
}
