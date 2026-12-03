/**
 * @fileoverview Tax-aware rebalance planner core (iteration 3b, §4).
 * Pure: builds a plan of orders from market weights, target policy weights and lots.
 * It never trades and never writes; the caller confirms the plan explicitly.
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import type { AssetClassId } from "./advisor-types";

export interface RebalanceLot {
  id: number;
  accountType: "IIS3" | "BROKER" | "DEPOSIT";
  assetClass: AssetClassId;
  secid: string;
  quantity: number;
  avgBuyPrice: number;
  priceRub: number;
  buyDate: string;
}

export interface RebalanceOrder {
  lotId: number | null;
  accountType: "IIS3" | "BROKER" | "DEPOSIT";
  assetClass: AssetClassId;
  secid: string;
  side: "buy" | "sell";
  quantity: number;
  amountRub: number;
  estimatedTaxRub: number;
  feeRub: number;
  reason: "drift" | "cash_flow" | "ldv";
  warnings: string[];
}

export interface RebalancePlanCore {
  asOfDate: string;
  trigger: "drift" | "calendar" | "none";
  before: Record<AssetClassId, number>;
  after: Record<AssetClassId, number>;
  orders: RebalanceOrder[];
  feasible: boolean;
  violations: string[];
}

export interface RebalanceInput {
  asOfDate: string;
  totalValueRub: number;
  currentWeights: Partial<Record<AssetClassId, number>>;
  targetWeights: Partial<Record<AssetClassId, number>>;
  lots: RebalanceLot[];
  cashRub?: number;
  calendarDue?: boolean;
  taxRate?: number;
  ldvWarnDays?: number;
  minCorridorPp?: number;
  relativeCorridor?: number;
  /** Classes for which an instrument exists (defaults + existing lots). */
  purchasableClasses?: AssetClassId[];
}

const DAYS_IN_YEAR = 365;
const LDV_YEARS = 3;
const LDV_WARN_DAYS = 180;
const TAX_RATE = 0.13;
const FEE_RATE = 0.0005;
const MIN_CORRIDOR_PP = 0.03;
const RELATIVE_CORRIDOR = 0.25;

function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.max(0, Math.floor((to - from) / 86_400_000));
}

function zeroWeights(): Record<AssetClassId, number> {
  return Object.fromEntries(ASSET_ORDER.map((id) => [id, 0])) as Record<AssetClassId, number>;
}

function normalized(source: Partial<Record<AssetClassId, number>>): Record<AssetClassId, number> {
  const out = zeroWeights();
  let sum = 0;
  for (const id of ASSET_ORDER) {
    const value = Math.max(0, source[id] ?? 0);
    out[id] = value;
    sum += value;
  }
  if (sum > 0) for (const id of ASSET_ORDER) out[id] /= sum;
  return out;
}

/** Drift trigger: any class outside max(3 п.п., 0.25·w*), or the calendar check. */
export function driftTriggered(
  current: Partial<Record<AssetClassId, number>>,
  target: Partial<Record<AssetClassId, number>>,
  minCorridorPp = MIN_CORRIDOR_PP,
  relative = RELATIVE_CORRIDOR,
): boolean {
  return ASSET_ORDER.some((id) => (
    Math.abs((current[id] ?? 0) - (target[id] ?? 0)) > Math.max(minCorridorPp, relative * (target[id] ?? 0))
  ));
}

function taxFor(lot: RebalanceLot, sellQuantity: number, taxRate: number): number {
  const profit = (lot.priceRub - lot.avgBuyPrice) * sellQuantity;
  return profit > 0 ? profit * taxRate : 0;
}

interface SellCandidate {
  lot: RebalanceLot;
  daysHeld: number;
  taxPerUnit: number;
  ldvAtRisk: boolean;
  taxed: boolean;
}

/** Funnel B (IIS-3, no withholding) before C (broker, LDV-aware), losses first. */
function rankCandidates(
  lots: RebalanceLot[],
  asOfDate: string,
  taxRate: number,
  ldvWarnDays: number,
): SellCandidate[] {
  return lots.map((lot) => {
    const daysHeld = daysBetween(lot.buyDate, asOfDate);
    const unitProfit = lot.priceRub - lot.avgBuyPrice;
    const ldvExempt = lot.accountType === "BROKER" && daysHeld >= LDV_YEARS * DAYS_IN_YEAR;
    const taxed = lot.accountType === "BROKER" && !ldvExempt;
    return {
      lot,
      daysHeld,
      taxPerUnit: taxed && unitProfit > 0 ? unitProfit * taxRate : 0,
      ldvAtRisk: taxed && LDV_YEARS * DAYS_IN_YEAR - daysHeld < ldvWarnDays,
      taxed,
    };
  }).sort((a, b) => {
    if (a.lot.accountType === "IIS3" && b.lot.accountType !== "IIS3") return -1;
    if (b.lot.accountType === "IIS3" && a.lot.accountType !== "IIS3") return 1;
    const aLoss = a.lot.priceRub < a.lot.avgBuyPrice ? 0 : 1;
    const bLoss = b.lot.priceRub < b.lot.avgBuyPrice ? 0 : 1;
    if (aLoss !== bLoss) return aLoss - bLoss;
    const aLdv = a.daysHeld >= LDV_YEARS * DAYS_IN_YEAR ? 0 : 1;
    const bLdv = b.daysHeld >= LDV_YEARS * DAYS_IN_YEAR ? 0 : 1;
    if (aLdv !== bLdv) return aLdv - bLdv;
    return a.taxPerUnit - b.taxPerUnit;
  });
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
  if (trigger === "none" || total <= 0) {
    return { asOfDate: input.asOfDate, trigger, before, after: { ...before }, orders: [], feasible: true, violations };
  }

  const orders: RebalanceOrder[] = [];
  let cash = initialCash;
  const deltas = zeroWeights();
  const totalWithCash = total + initialCash;
  for (const id of ASSET_ORDER) {
    deltas[id] = target[id] * totalWithCash - before[id] * total;
  }

  // Level A — Cash-Flow First: free cash covers underweights before any sale.
  for (const id of ASSET_ORDER) {
    if (deltas[id]! <= 0 || cash <= 1) continue;
    const use = Math.min(deltas[id]!, cash);
    if (use <= 1) continue;
    orders.push({
      lotId: null, accountType: "BROKER", assetClass: id, secid: "", side: "buy",
      quantity: 0, amountRub: round2(use), estimatedTaxRub: 0,
      feeRub: round2(use * FEE_RATE), reason: "cash_flow", warnings: [],
    });
    deltas[id] = deltas[id]! - use;
    cash -= use;
  }

  // Levels B/C — sells, IIS-3 first, then broker sorted by tax/LDV.
  let available = cash;
  for (const id of ASSET_ORDER) {
    if (deltas[id]! >= 0) continue;
    let remaining = -deltas[id]!;
    const candidates = rankCandidates(
      input.lots.filter((lot) => lot.assetClass === id && lot.accountType !== "DEPOSIT" && lot.quantity > 0 && lot.priceRub > 0),
      input.asOfDate,
      taxRate,
      input.ldvWarnDays ?? LDV_WARN_DAYS,
    );
    for (const candidate of candidates) {
      if (remaining <= 1e-6) break;
      const units = Math.min(candidate.lot.quantity, Math.max(1, Math.ceil(remaining / candidate.lot.priceRub)));
      if (units <= 0) continue;
      const amount = units * candidate.lot.priceRub;
      const tax = candidate.taxed ? taxFor(candidate.lot, units, taxRate) : 0;
      const warnings: string[] = [];
      if (candidate.ldvAtRisk) warnings.push("LDV_AT_RISK");
      orders.push({
        lotId: candidate.lot.id,
        accountType: candidate.lot.accountType,
        assetClass: id,
        secid: candidate.lot.secid,
        side: "sell",
        quantity: units,
        amountRub: round2(amount),
        estimatedTaxRub: round2(tax),
        feeRub: round2(amount * FEE_RATE),
        reason: candidate.ldvAtRisk ? "ldv" : "drift",
        warnings,
      });
      remaining -= amount;
      available += amount - tax;
    }
    if (remaining > 1e-6) violations.push(`${id}: не хватает лотов, чтобы продать ${round2(remaining)} ₽`);
  }

  const pools = new Map<"IIS3" | "BROKER", number>([["IIS3", 0], ["BROKER", cash]]);
  for (const order of orders) {
    if (order.side !== "sell") continue;
    const account = order.accountType === "IIS3" ? "IIS3" : "BROKER";
    pools.set(account, (pools.get(account) ?? 0) + order.amountRub - order.estimatedTaxRub);
  }
  const buyClasses = ASSET_ORDER.filter((id) => deltas[id]! > 0);
  const needed = buyClasses.reduce((sum, id) => sum + deltas[id]!, 0);
  const budget = Math.min(available, needed);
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
      const use = Math.min(pool, left);
      if (use <= 1) continue;
      orders.push({
        lotId: null, accountType: account, assetClass: id, secid: "", side: "buy",
        quantity: 0, amountRub: round2(use), estimatedTaxRub: 0,
        feeRub: round2(use * FEE_RATE), reason: "drift", warnings: [],
      });
      pools.set(account, pool - use);
      left -= use;
    }
  }
  if (budget + 1e-6 < needed) {
    violations.push(`недостаточно средств: нужно ${round2(needed)} ₽, доступно ${round2(budget)} ₽`);
  }

  const scale = total + initialCash;
  const after = zeroWeights();
  for (const id of ASSET_ORDER) after[id] = (before[id] ?? 0) * total / scale;
  for (const order of orders) {
    const shift = (order.side === "sell" ? -order.amountRub : order.amountRub) / scale;
    after[order.assetClass] = (after[order.assetClass] ?? 0) + shift;
  }
  return { asOfDate: input.asOfDate, trigger, before, after, orders, feasible: violations.length === 0, violations };
}

const round2 = (value: number): number => Math.round(value * 100) / 100;
