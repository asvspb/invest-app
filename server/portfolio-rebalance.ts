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
import { buildRebalancePlan, type RebalanceOrder } from "../src/shared/portfolio-rebalance";
import { runGates } from "../src/shared/portfolio-gates-run";
import type { AssetClassId } from "../src/shared/advisor-types";
import type { RiskProfileInput } from "../src/shared/portfolio-types";

export type { Representative } from "./portfolio-rebalance-inputs";

const PLAN_DISCLAIMER_RU =
  "План — предложение для человека, а не рекомендация и не исполнение. "
  + "Налоги оценочные (TD-17); решение и подтверждение за владельцем.";

export interface ConfirmInput {
  planId: string;
  policyVersionId: number;
  orders: RebalanceOrder[];
  representatives: Map<string, Representative>;
  today: string;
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

/** Transactional confirmation; testable on an in-memory database. */
export function confirmRebalance(db: Database.Database, input: ConfirmInput): void {
  const active = db.prepare("SELECT id FROM policy_versions WHERE is_active = 1")
    .get() as { id: number } | undefined;
  if (!active || active.id !== input.policyVersionId) {
    throw new StoreError(409, "policy changed since the plan was built");
  }
  const write = db.transaction((): void => {
    const duplicate = db.prepare("SELECT plan_id FROM rebalance_confirmations WHERE plan_id = ?")
      .get(input.planId);
    if (duplicate) throw new StoreError(409, "plan already confirmed");
    const now = new Date().toISOString();
    for (const order of input.orders) {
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
        db.prepare(
          "INSERT INTO portfolio_transactions (lot_id, ts, kind, account_type, secid, quantity,"
          + " amount_rub, tax_rub, fee_rub, policy_version_id, reason)"
          + " VALUES (?, ?, 'sell', ?, ?, ?, ?, ?, ?, ?, 'rebalance')",
        ).run(
          lot.id, now, lot.account_type, lot.secid, order.quantity,
          order.amountRub, order.estimatedTaxRub, order.feeRub, input.policyVersionId,
        );
        continue;
      }
      // §3.4: ордера корзины приходят с конкретным secid и целым количеством лотов.
      const isBasketOrder = order.quantity > 0 && order.secid;
      let secid: string;
      let title: string;
      let quantity: number;
      let priceRub: number;
      let amountRub = order.amountRub;
      let feeRub = order.feeRub;
      if (isBasketOrder) {
        secid = order.secid;
        title = `Ребаланс: ${order.secid}`;
        quantity = order.quantity;
        priceRub = quantity > 0 ? Math.max(1e-9, order.amountRub / order.quantity) : 1;
      } else {
        // Legacy-фолбэк для тестов/старых клиентов: абстрактная покупка по representative.
        const representative = input.representatives.get(order.assetClass);
        if (!representative) {
          throw new StoreError(400, `no instrument to buy for ${order.assetClass}; load a lot first`);
        }
        secid = representative.secid;
        title = `Ребаланс: ${representative.title}`;
        quantity = order.amountRub / Math.max(1e-9, representative.priceRub);
        priceRub = representative.priceRub;
        void amountRub; void feeRub;
        amountRub = order.amountRub;
        feeRub = order.feeRub;
      }
      const info = db.prepare(
        "INSERT INTO portfolio_lots (account_type, asset_class, secid, title, quantity,"
        + " avg_buy_price, buy_date, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'open')",
      ).run(
        order.accountType, order.assetClass, secid,
        title, quantity, priceRub, input.today,
      );
      db.prepare(
        "INSERT INTO portfolio_transactions (lot_id, ts, kind, account_type, secid, quantity,"
        + " amount_rub, tax_rub, fee_rub, policy_version_id, reason)"
        + " VALUES (?, ?, 'buy', ?, ?, ?, ?, 0, ?, ?, 'rebalance')",
      ).run(
        Number(info.lastInsertRowid), now, order.accountType, secid, quantity,
        amountRub, feeRub, input.policyVersionId,
      );
    }
    db.prepare(
      "INSERT INTO rebalance_confirmations (plan_id, policy_version_id, confirmed_at) VALUES (?, ?, ?)",
    ).run(input.planId, input.policyVersionId, now);
  });
  write();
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
      const weights = parseWeights(policy.weights_json);
      const profile = JSON.parse(policy.profile_json) as RiskProfileInput;
      const rawLots = listLots(getDb(), "open");
      const lots = rawLots.map((lot) => ({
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
        cashRub,
        calendarDue: calendarDue(policy.approved_at),
        purchasableClasses: [
          ...new Set([
            ...lots.map((lot) => lot.assetClass),
            ...defaultBasketClasses(),
          ]),
        ],
      });
      // §3.4: исполнение корзиной + целые лоты ДО gatesAfter и снимка плана.
      const baskets: Map<AssetClassId, Basket> = await defaultBaskets();
      const resolved = resolveBuyOrdersToBasket(plan, resolveBaskets(lots, baskets));
      const basketPlan = {
        ...plan,
        orders: resolved.orders,
        residualCashRub: Math.round((plan.residualCashRub + resolved.residualRub) * 100) / 100,
      };
      const violations = resolved.skipped.length > 0
        ? [...plan.violations, ...resolved.skipped]
        : plan.violations;
      const fullPlan = { ...basketPlan, violations, feasible: violations.length === 0 };
      const history = assembleHistoryMatrix(readHistoryRows(), buildPresetFallback(), {
        today: mskToday(),
        days: 1250,
      });
      const gatesAfter = runGates({
        mode: "express",
        weights: fullPlan.after,
        profile,
        keyRatePercent: policy.anchor_key_rate,
        history,
      });
      const planId = newPlanId();
      savePlanSnapshot({
        planId,
        createdAt: Date.now(),
        policyVersionId: policy.id,
        lotsHash: computeLotsHash(rawLots, policy.id),
        orders: fullPlan.orders,
        gatesAfterStatus: gatesAfter.report.overallStatus,
        feasible: fullPlan.feasible,
      });
      res.json({
        planId,
        policyVersionId: policy.id,
        ...fullPlan,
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
