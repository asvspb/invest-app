/**
 * @fileoverview Transactional rebalance confirmation (Batch 3 §3.4): basket orders carry
 * concrete secid and whole lots; legacy abstract buys fall back to representatives.
 */

import type Database from "better-sqlite3";
import { getDb } from "./db";
import { StoreError } from "./portfolio-errors";
import {
  calendarDue,
  defaultBasketClasses,
  defaultBaskets,
  mskToday,
  parseWeights,
  type Representative,
} from "./portfolio-rebalance-inputs";
import { resolveBuyOrdersToBasket, resolveBaskets, type Basket } from "../src/shared/portfolio-rebalance-basket";
import { listLots } from "./portfolio-store";
import { captureMacroPassport } from "./macro-passport";
import { MACRO_PASSPORT_NOTE_RU } from "../src/shared/macro-passport";
import { readHistoryRows } from "./market-history";
import { assembleHistoryMatrix, buildPresetFallback } from "./history-matrix";
import { newPlanId, computeLotsHash, savePlanSnapshot } from "./portfolio-plan-cache";
import { runGates } from "../src/shared/portfolio-gates-run";
import { buildRebalancePlan, type RebalancePlanCore } from "../src/shared/portfolio-rebalance";
import { ASSET_ORDER } from "../src/shared/advisor-portfolio";
import type { AssetClassId } from "../src/shared/advisor-types";
import type { RiskProfileInput } from "../src/shared/portfolio-types";
import type { RebalanceOrder } from "../src/shared/portfolio-rebalance";

export interface PlanRouteContext {
  /** SQLite-соединение роута; при отсутствии — глобальный getDb(). */
  db?: Database.Database;
  policy: { id: number; anchor_key_rate: number; approved_at: string; weights_json: string };
  profile: RiskProfileInput;
  rawLots: ReturnType<typeof listLots>;
  lots: Array<{
    id: number; accountType: "IIS3" | "BROKER" | "DEPOSIT"; assetClass: AssetClassId;
    secid: string; quantity: number; avgBuyPrice: number; priceRub: number; buyDate: string;
  }>;
  cashRub: number;
  marketValueRub: number;
  byClass: Record<string, { share: number }>;
}

const PLAN_DISCLAIMER_RU =
  "План — предложение для человека, а не рекомендация и не исполнение. "
  + "Налоги оценочные (TD-17); решение и подтверждение за владельцем.";

/**
 * §3.4: недоразвёрнутый остаток корзины (dust/skipped) — это кэш: вычитается из
 * класса-источника (он фактически получил меньше плана) и появляется в
 * money_market; после нормируется к 1. Без вычитания класс-источник остался бы
 * искусственно завышенным в gatesAfter.
 */
function foldResidualIntoAfter(
  plan: RebalancePlanCore,
  residualByClass: Partial<Record<AssetClassId, number>>,
  capitalRub: number,
): Record<AssetClassId, number> {
  const after = { ...plan.after };
  if (capitalRub <= 0) return after;
  for (const value of Object.values(residualByClass)) {
    if (!value) continue;
    const shift = value / capitalRub;
    after.money_market = (after.money_market ?? 0) + shift;
  }
  for (const [classId, value] of Object.entries(residualByClass)) {
    if (!value) continue;
    after[classId as AssetClassId] = Math.max(0, (after[classId as AssetClassId] ?? 0) - value / capitalRub);
  }
  const sum = ASSET_ORDER.reduce((acc, id) => acc + (after[id] ?? 0), 0);
  if (sum > 0) for (const id of ASSET_ORDER) after[id] = (after[id] ?? 0) / sum;
  return after;
}

/** Собирает план с корзинами и целыми лотами; violations включают skipped-ноги. */
async function buildBasketPlan(
  plan: RebalancePlanCore,
  lots: Array<{ assetClass: AssetClassId; secid: string; priceRub: number }>,
  capitalRub: number,
): Promise<RebalancePlanCore> {
  const baskets: Map<AssetClassId, Basket> = await defaultBaskets();
  const resolved = resolveBuyOrdersToBasket(plan, resolveBaskets(lots, baskets));
  const totalFeeRub = Math.round(
    resolved.orders.reduce((sum, order) => sum + order.feeRub, 0) * 100,
  ) / 100;
  const violations = resolved.skipped.length > 0
    ? [...plan.violations, ...resolved.skipped]
    : plan.violations;
  return {
    ...plan,
    orders: resolved.orders,
    after: foldResidualIntoAfter(plan, resolved.residualByClass, capitalRub),
    residualCashRub: Math.round((plan.residualCashRub + resolved.residualRub) * 100) / 100,
    totalFeeRub,
    violations,
    feasible: violations.length === 0,
  };
}

/** Собирает итоговый план с корзинами, gatesAfter и снимком (GET /rebalance-plan). */
export async function buildRebalanceResponse(ctx: PlanRouteContext): Promise<Record<string, unknown>> {
  const weights = parseWeights(ctx.policy.weights_json);
  const currentWeights = Object.fromEntries(
    Object.entries(ctx.byClass).map(([id, entry]) => [id, entry.share]),
  ) as Record<AssetClassId, number>;
  const draft = buildRebalancePlan({
    asOfDate: mskToday(),
    totalValueRub: ctx.marketValueRub,
    currentWeights,
    targetWeights: weights,
    lots: ctx.lots,
    cashRub: ctx.cashRub,
    calendarDue: calendarDue(ctx.policy.approved_at),
    purchasableClasses: [
      ...new Set([...ctx.lots.map((lot) => lot.assetClass), ...defaultBasketClasses()]),
    ],
  });
  const fullPlan = await buildBasketPlan(draft, ctx.lots, ctx.marketValueRub + ctx.cashRub);
  const history = assembleHistoryMatrix(readHistoryRows(), buildPresetFallback(), {
    today: mskToday(),
    days: 1250,
  });
  const gatesAfter = runGates({
    mode: "express",
    weights: fullPlan.after,
    profile: ctx.profile,
    keyRatePercent: ctx.policy.anchor_key_rate,
    history,
  });
  const planId = newPlanId();
  savePlanSnapshot({
    planId,
    createdAt: Date.now(),
    policyVersionId: ctx.policy.id,
    lotsHash: computeLotsHash(ctx.rawLots, ctx.policy.id),
    orders: fullPlan.orders,
    gatesAfterStatus: gatesAfter.report.overallStatus,
    feasible: fullPlan.feasible,
  });
  return {
    planId,
    policyVersionId: ctx.policy.id,
    ...fullPlan,
    gatesAfter: gatesAfter.report,
    // Справочный снимок макро-среды: только чтение; отказ → null (не влияет на план).
    macroPassport: readMacroPassportBestEffort(ctx.db),
    macroPassportNoteRu: MACRO_PASSPORT_NOTE_RU,
    disclaimerRu: PLAN_DISCLAIMER_RU,
  };
}

function readMacroPassportBestEffort(db?: Database.Database): unknown {
  try {
    return captureMacroPassport(db ?? getDb());
  } catch (err) {
    console.warn("rebalance macro passport failed:", (err as Error).message);
    return null;
  }
}

export type { Representative } from "./portfolio-rebalance-inputs";

export interface ConfirmInput {
  planId: string;
  policyVersionId: number;
  orders: RebalanceOrder[];
  representatives: Map<string, Representative>;
  today: string;
}

type OrderRow = { lot_id: number | null; ts: string; account_type: string; secid: string; quantity: number };

function insertTransaction(
  db: Database.Database,
  kind: "buy" | "sell",
  row: OrderRow,
  amountRub: number,
  taxRub: number,
  feeRub: number,
  policyVersionId: number,
): void {
  db.prepare(
    "INSERT INTO portfolio_transactions (lot_id, ts, kind, account_type, secid, quantity,"
    + " amount_rub, tax_rub, fee_rub, policy_version_id, reason)"
    + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rebalance')",
  ).run(
    row.lot_id, row.ts, kind, row.account_type, row.secid, row.quantity,
    amountRub, taxRub, feeRub, policyVersionId,
  );
}

/** Sell: сокращает лот (или закрывает) и пишет транзакцию. */
function applySellOrder(
  db: Database.Database,
  order: RebalanceOrder,
  now: string,
  policyVersionId: number,
): void {
  const lot = db.prepare("SELECT * FROM portfolio_lots WHERE id = ?")
    .get(order.lotId) as { id: number; quantity: number; status: string; account_type: string; secid: string } | undefined;
  if (!lot) throw new StoreError(404, `lot ${order.lotId} not found`);
  if (lot.status !== "open") throw new StoreError(409, `lot ${order.lotId} is closed`);
  if (!(order.quantity > 0) || order.quantity > lot.quantity + 1e-9) {
    throw new StoreError(400, `sell quantity exceeds lot ${order.lotId}`);
  }
  const left = Math.max(0, lot.quantity - order.quantity);
  db.prepare("UPDATE portfolio_lots SET quantity = ?, status = ? WHERE id = ?")
    .run(left, left <= 1e-9 ? "closed" : "open", order.lotId);
  insertTransaction(db, "sell", {
    lot_id: lot.id, ts: now, account_type: lot.account_type, secid: lot.secid,
    quantity: order.quantity,
  }, order.amountRub, order.estimatedTaxRub, order.feeRub, policyVersionId);
}

/** Buy: создаёт лот по secid/price и пишет транзакцию (quantity > 0, price > 0). */
function applyBuyOrder(
  db: Database.Database,
  order: RebalanceOrder,
  execution: { secid: string; title: string; quantity: number; priceRub: number; amountRub: number; feeRub: number },
  now: string,
  policyVersionId: number,
): void {
  if (!(execution.quantity > 0)) throw new StoreError(400, "buy quantity must be positive");
  if (!(execution.priceRub > 0)) throw new StoreError(400, "buy price must be positive");
  const info = db.prepare(
    "INSERT INTO portfolio_lots (account_type, asset_class, secid, title, quantity,"
    + " avg_buy_price, buy_date, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'open')",
  ).run(
    order.accountType, order.assetClass, execution.secid,
    execution.title, execution.quantity, execution.priceRub, mskToday(),
  );
  insertTransaction(db, "buy", {
    lot_id: Number(info.lastInsertRowid), ts: now, account_type: order.accountType,
    secid: execution.secid, quantity: execution.quantity,
  }, execution.amountRub, 0, execution.feeRub, policyVersionId);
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
        applySellOrder(db, order, now, input.policyVersionId);
        continue;
      }
      // §3.4: ордера корзины приходят с конкретным secid и целым количеством лотов.
      const isBasketOrder = order.quantity > 0 && order.secid;
      if (isBasketOrder && !(order.amountRub > 0)) {
        throw new StoreError(400, "buy amountRub must be positive");
      }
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
        priceRub = order.quantity > 0 ? Math.max(1e-9, order.amountRub / order.quantity) : 1;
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
      }
      applyBuyOrder(db, order, { secid, title, quantity, priceRub, amountRub, feeRub }, now, input.policyVersionId);
    }
    db.prepare(
      "INSERT INTO rebalance_confirmations (plan_id, policy_version_id, confirmed_at) VALUES (?, ?, ?)",
    ).run(input.planId, input.policyVersionId, now);
  });
  write();
}
