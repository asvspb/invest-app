/**
 * @fileoverview Tax-aware rebalance planner core (iteration 3b, §4).
 * Pure: builds a plan of orders from market weights, target policy weights and lots.
 * It never trades and never writes; the caller confirms the plan explicitly.
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import type { AssetClassId } from "./advisor-types";
import {
  applyBrokerTaxNetting, LDV_WARN_DAYS, rankCandidates, type PendingSell,
} from "./portfolio-rebalance-tax";

export interface RebalanceLot {
  id: number; accountType: "IIS3" | "BROKER" | "DEPOSIT"; assetClass: AssetClassId; secid: string;
  quantity: number; avgBuyPrice: number; priceRub: number; buyDate: string;
}

export interface RebalanceOrder {
  lotId: number | null; accountType: "IIS3" | "BROKER" | "DEPOSIT"; assetClass: AssetClassId; secid: string;
  side: "buy" | "sell"; quantity: number; amountRub: number; estimatedTaxRub: number; feeRub: number;
  reason: "drift" | "cash_flow" | "ldv"; warnings: string[];
}

export interface RebalancePlanCore {
  asOfDate: string; trigger: "drift" | "calendar" | "none";
  before: Record<AssetClassId, number>; after: Record<AssetClassId, number>;
  orders: RebalanceOrder[]; feasible: boolean; violations: string[];
  residualCashRub: number; totalTaxRub: number; totalFeeRub: number;
}

export interface RebalanceInput {
  asOfDate: string; totalValueRub: number; currentWeights: Partial<Record<AssetClassId, number>>;
  targetWeights: Partial<Record<AssetClassId, number>>; lots: RebalanceLot[];
  cashRub?: number; calendarDue?: boolean; taxRate?: number; ldvWarnDays?: number;
  minCorridorPp?: number; relativeCorridor?: number;
  /** Classes for which an instrument exists (defaults + existing lots). */
  purchasableClasses?: AssetClassId[];
}

const TAX_RATE = 0.13, FEE_RATE = 0.0005;
const MIN_CORRIDOR_PP = 0.03, RELATIVE_CORRIDOR = 0.25;

const round2 = (value: number): number => Math.round(value * 100) / 100;

function zeroWeights(): Record<AssetClassId, number> {
  return Object.fromEntries(ASSET_ORDER.map((id) => [id, 0])) as Record<AssetClassId, number>;
}

function normalized(source: Partial<Record<AssetClassId, number>>): Record<AssetClassId, number> {
  const out = zeroWeights();
  let sum = 0;
  for (const id of ASSET_ORDER) {
    out[id] = Math.max(0, source[id] ?? 0);
    sum += out[id]!;
  }
  if (sum > 0) for (const id of ASSET_ORDER) out[id] /= sum;
  return out;
}

/** Drift trigger: any class outside max(3 п.п., 0.25·w*), or the calendar check. */
export function driftTriggered(
  current: Partial<Record<AssetClassId, number>>, target: Partial<Record<AssetClassId, number>>,
  minCorridorPp = MIN_CORRIDOR_PP, relative = RELATIVE_CORRIDOR,
): boolean {
  return ASSET_ORDER.some((id) => (
    Math.abs((current[id] ?? 0) - (target[id] ?? 0)) > Math.max(minCorridorPp, relative * (target[id] ?? 0))
  ));
}

/** Level A — Cash-Flow First: free cash covers underweights (fee is deducted from cash). */
function applyCashFlowBuys(
  deltas: Record<AssetClassId, number>,
  cashRub: number,
  purchasableClasses?: AssetClassId[],
): { cash: number; orders: RebalanceOrder[]; violations: string[] } {
  const orders: RebalanceOrder[] = [];
  const violations: string[] = [];
  let cash = cashRub;
  for (const id of ASSET_ORDER) {
    if (deltas[id]! <= 0 || cash <= 1) continue;
    if (purchasableClasses && !purchasableClasses.includes(id)) {
      violations.push(`${id}: нет инструмента для покупки — добавьте лот`);
      deltas[id] = 0;
      continue;
    }
    const maxBuy = cash / (1 + FEE_RATE);
    const use = Math.min(deltas[id]!, maxBuy);
    if (use <= 1) continue;
    const amountRub = round2(use);
    const fee = round2(use * FEE_RATE);
    orders.push({
      lotId: null, accountType: "BROKER", assetClass: id, secid: "", side: "buy",
      quantity: 0, amountRub, estimatedTaxRub: 0, feeRub: fee, reason: "cash_flow", warnings: [],
    });
    deltas[id] = deltas[id]! - use;
    cash = Math.max(0, cash - amountRub - fee);
  }
  return { cash, orders, violations };
}

/** Levels B/C — sells, IIS-3 first, then broker sorted by tax/LDV, with broker netting. */
function planSells(
  input: RebalanceInput,
  deltas: Record<AssetClassId, number>,
  taxRate: number,
): { orders: RebalanceOrder[]; violations: string[] } {
  const orders: RebalanceOrder[] = [];
  const pending: PendingSell[] = [];
  const violations: string[] = [];
  for (const id of ASSET_ORDER) {
    if (deltas[id]! >= 0) continue;
    let remaining = -deltas[id]!;
    const candidates = rankCandidates(
      input.lots.filter((lot) => lot.assetClass === id && lot.accountType !== "DEPOSIT" && lot.quantity > 0 && lot.priceRub > 0),
      input.asOfDate, taxRate, input.ldvWarnDays ?? LDV_WARN_DAYS,
    );
    for (const candidate of candidates) {
      if (remaining <= 1e-6) break;
      const units = Math.min(candidate.lot.quantity, Math.max(1, Math.ceil(remaining / candidate.lot.priceRub)));
      if (units <= 0) continue;
      const amount = units * candidate.lot.priceRub;
      const rawTax = candidate.taxed
        ? Math.max(0, (candidate.lot.priceRub - candidate.lot.avgBuyPrice) * units) * taxRate : 0;
      orders.push({
        lotId: candidate.lot.id, accountType: candidate.lot.accountType, assetClass: id,
        secid: candidate.lot.secid, side: "sell", quantity: units,
        amountRub: round2(amount), estimatedTaxRub: round2(rawTax), feeRub: round2(amount * FEE_RATE),
        reason: candidate.ldvAtRisk ? "ldv" : "drift",
        warnings: candidate.ldvAtRisk ? ["LDV_AT_RISK"] : [],
      });
      pending.push({ lot: candidate.lot, units, taxed: candidate.taxed, estimatedTaxRub: 0 });
      remaining -= amount;
    }
    if (remaining > 1e-6) violations.push(`${id}: не хватает лотов, чтобы продать ${round2(remaining)} ₽`);
  }
  applyBrokerTaxNetting(pending, taxRate);
  for (let i = 0; i < pending.length; i += 1) orders[i]!.estimatedTaxRub = pending[i]!.estimatedTaxRub;
  return { orders, violations };
}

/** Buys financed by sale proceeds (pools: IIS-3 first, then broker; fee inside the pool). */
function planProceedsBuys(
  input: RebalanceInput,
  deltas: Record<AssetClassId, number>,
  pools: Map<"IIS3" | "BROKER", number>,
): { orders: RebalanceOrder[]; violations: string[]; needed: number; budget: number } {
  const orders: RebalanceOrder[] = [];
  const violations: string[] = [];
  const buyClasses = ASSET_ORDER.filter((id) => deltas[id]! > 0);
  const needed = buyClasses.reduce((sum, id) => sum + deltas[id]!, 0);
  const poolCapacity = ((pools.get("IIS3") ?? 0) + (pools.get("BROKER") ?? 0)) / (1 + FEE_RATE);
  const budget = Math.min(poolCapacity, needed);
  for (const id of buyClasses) {
    if (input.purchasableClasses && !input.purchasableClasses.includes(id)) {
      violations.push(`${id}: нет инструмента для покупки — добавьте лот`);
      continue;
    }
    const share = needed > 0 ? deltas[id]! / needed : 0;
    let left = budget * share;
    if (left <= 1) continue;
    for (const account of ["IIS3", "BROKER"] as const) {
      if (left <= 1) break;
      const pool = pools.get(account) ?? 0;
      const use = Math.min(pool / (1 + FEE_RATE), left);
      if (use <= 1) continue;
      const amountRub = round2(use);
      const fee = round2(use * FEE_RATE);
      orders.push({
        lotId: null, accountType: account, assetClass: id, secid: "", side: "buy",
        quantity: 0, amountRub, estimatedTaxRub: 0, feeRub: fee, reason: "drift", warnings: [],
      });
      pools.set(account, Math.max(0, pool - amountRub - fee));
      left -= use;
    }
  }
  return { orders, violations, needed, budget };
}

/** Plans cash-first buys, then sells (IIS-3 before broker), then buys from proceeds. */
export function buildRebalancePlan(input: RebalanceInput): RebalancePlanCore {
  const before = normalized(input.currentWeights);
  const target = normalized(input.targetWeights);
  const total = Math.max(0, input.totalValueRub);
  const initialCash = Math.max(0, input.cashRub ?? 0);
  const taxRate = input.taxRate ?? TAX_RATE;
  const trigger: RebalancePlanCore["trigger"] = input.calendarDue
    ? "calendar"
    : driftTriggered(before, target, input.minCorridorPp, input.relativeCorridor) ? "drift" : "none";
  const violations: string[] = [];
  if (total <= 0 || (trigger === "none" && initialCash <= 1)) {
    return {
      asOfDate: input.asOfDate, trigger, before, after: { ...before },
      orders: [], feasible: true, violations,
      residualCashRub: 0, totalTaxRub: 0, totalFeeRub: 0,
    };
  }
  const orders: RebalanceOrder[] = [];
  const deltas = zeroWeights();
  const totalWithCash = total + initialCash;
  for (const id of ASSET_ORDER) deltas[id] = target[id] * totalWithCash - before[id] * total;

  const cashState = applyCashFlowBuys(deltas, initialCash, input.purchasableClasses);
  orders.push(...cashState.orders);
  violations.push(...cashState.violations);

  // Pools (IIS-3, BROKER): sale proceeds net of netted tax and sale fee.
  const pools = new Map<"IIS3" | "BROKER", number>([["IIS3", 0], ["BROKER", cashState.cash]]);
  // trigger === "none" + cash > 0: только Level A (пополнение без продаж, §2.3).
  if (trigger !== "none") {
    const sells = planSells(input, deltas, taxRate);
    orders.push(...sells.orders);
    violations.push(...sells.violations);
    for (const order of sells.orders) {
      const account = order.accountType === "IIS3" ? "IIS3" : "BROKER";
      pools.set(account, (pools.get(account) ?? 0) + order.amountRub - order.estimatedTaxRub - order.feeRub);
    }
    const buys = planProceedsBuys(input, deltas, pools);
    orders.push(...buys.orders);
    violations.push(...buys.violations);
    const totalFriction = orders.reduce((sum, order) => sum + order.estimatedTaxRub + order.feeRub, 0);
    if (buys.needed - buys.budget - totalFriction > 1) {
      violations.push(`недостаточно средств: нужно ${round2(buys.needed)} ₽, доступно ${round2(buys.budget)} ₽`);
    }
  }

  const totalTaxRub = round2(orders.reduce((sum, order) => sum + order.estimatedTaxRub, 0));
  const totalFeeRub = round2(orders.reduce((sum, order) => sum + order.feeRub, 0));
  const residualCashRub = round2((pools.get("IIS3") ?? 0) + (pools.get("BROKER") ?? 0));
  // Стоимость активов после сделок (в рублях): кэш-остаток относится к money_market,
  // капитал уменьшается на налоги/комиссии → нормируем after на фактический капитал.
  const valueAfter = zeroWeights();
  for (const id of ASSET_ORDER) valueAfter[id] = (before[id] ?? 0) * total;
  for (const order of orders) {
    valueAfter[order.assetClass] = (valueAfter[order.assetClass] ?? 0)
      + (order.side === "sell" ? -order.amountRub : order.amountRub);
  }
  valueAfter.money_market = (valueAfter.money_market ?? 0) + residualCashRub;
  for (const id of ASSET_ORDER) valueAfter[id] = Math.max(0, valueAfter[id] ?? 0);
  const postTradeCapitalRub = ASSET_ORDER.reduce((sum, id) => sum + valueAfter[id], 0);
  const after = zeroWeights();
  if (postTradeCapitalRub > 0) {
    for (const id of ASSET_ORDER) after[id] = (valueAfter[id] ?? 0) / postTradeCapitalRub;
  }
  return {
    asOfDate: input.asOfDate, trigger, before, after, orders,
    feasible: violations.length === 0, violations,
    residualCashRub, totalTaxRub, totalFeeRub,
  };
}
