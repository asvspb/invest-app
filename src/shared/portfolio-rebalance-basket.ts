/**
 * @fileoverview Basket execution for rebalance buy-orders (Batch 3 §3.4): split abstract
 * buy-orders into basket legs, round to whole lots, park the remainder in residual cash.
 */

import { ASSET_ORDER } from "./advisor-order";
import type { AssetClassId } from "./advisor-types";
import type { RebalanceOrder, RebalancePlanCore } from "./portfolio-rebalance";

const FEE_RATE = 0.0005;

export interface BasketLeg {
  secid: string;
  market: string;
  weight: number;
  priceRub: number;
  lotSize: number;
  title: string;
}

export interface Basket {
  assetClass: AssetClassId;
  legs: BasketLeg[];
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * Splits each abstract buy-order into whole-lot basket legs; the undeployable remainder
 * (rounding + sub-lot dust) is returned separately and must be folded into residualCashRub.
 * Sell orders pass through untouched.
 */
export interface BasketResolution {
  orders: RebalanceOrder[];
  /** Суммарный недоразвёрнутый остаток (dust + skipped), ₽. */
  residualRub: number;
  /** Остаток по классу-источнику: его вес в after должен уменьшиться на эту сумму. */
  residualByClass: Partial<Record<AssetClassId, number>>;
  skipped: string[];
}

export function resolveBuyOrdersToBasket(
  plan: RebalancePlanCore,
  baskets: Map<AssetClassId, Basket>,
): BasketResolution {
  const orders: RebalanceOrder[] = [];
  let residualRub = 0;
  const residualByClass: Partial<Record<AssetClassId, number>> = {};
  const skipped: string[] = [];
  for (const order of plan.orders) {
    if (order.side === "sell") {
      orders.push(order);
      continue;
    }
    const basket = baskets.get(order.assetClass);
    if (!basket || basket.legs.length === 0) {
      skipped.push(`${order.assetClass}: нет корзины исполнения`);
      residualRub += order.amountRub + order.feeRub;
      residualByClass[order.assetClass] = (residualByClass[order.assetClass] ?? 0)
        + order.amountRub + order.feeRub;
      continue;
    }
    const totalWeight = basket.legs.reduce((sum, leg) => sum + leg.weight, 0) || 1;
    let deployed = 0;
    let feeTotal = 0;
    basket.legs.forEach((leg, legIndex) => {
      const isLast = legIndex === basket.legs.length - 1;
      const targetLegRub = isLast
        ? order.amountRub - deployed
        : order.amountRub * (leg.weight / totalWeight);
      const lotCost = Math.max(1e-9, leg.priceRub * Math.max(1, leg.lotSize));
      const lotsCount = Math.floor(targetLegRub / lotCost);
      if (lotsCount <= 0) return;
      const quantity = lotsCount * Math.max(1, leg.lotSize);
      const actualAmount = round2(quantity * leg.priceRub);
      const feeRub = round2(actualAmount * FEE_RATE);
      deployed += actualAmount + feeRub;
      feeTotal += feeRub;
      orders.push({
        lotId: null,
        accountType: order.accountType,
        assetClass: order.assetClass,
        secid: leg.secid,
        side: "buy",
        quantity,
        amountRub: actualAmount,
        estimatedTaxRub: 0,
        feeRub,
        reason: order.reason,
        warnings: order.warnings,
      });
    });
    const dust = Math.max(0, order.amountRub + order.feeRub - deployed);
    residualRub += dust;
    residualByClass[order.assetClass] = (residualByClass[order.assetClass] ?? 0) + dust;
    if (deployed <= 0) {
      skipped.push(`${order.assetClass}: сумма покупки меньше 1 лота`);
    }
    void feeTotal;
  }
  return { orders, residualRub, residualByClass, skipped };
}

/** Basket per class from open lots (grouped by secid) or the default basket with quotes. */
export function resolveBaskets(
  lots: Array<{ assetClass: AssetClassId; secid: string; priceRub: number }>,
  defaults: Map<AssetClassId, Basket>,
): Map<AssetClassId, Basket> {
  const baskets = new Map<AssetClassId, Basket>();
  const grouped = new Map<AssetClassId, Map<string, { secid: string; priceRub: number }>>();
  for (const lot of lots) {
    if (!(lot.priceRub > 0) || !lot.secid) continue;
    let bySecid = grouped.get(lot.assetClass);
    if (!bySecid) {
      bySecid = new Map();
      grouped.set(lot.assetClass, bySecid);
    }
    const existing = bySecid.get(lot.secid);
    if (existing) {
      // Средняя цена по классу: докупка выравнивает позиции, а не усредняет случайно.
      const count = bySecid.size;
      existing.priceRub = round2((existing.priceRub * count + lot.priceRub) / (count + 1));
    } else {
      bySecid.set(lot.secid, { secid: lot.secid, priceRub: lot.priceRub });
    }
  }
  for (const id of ASSET_ORDER) {
    const bySecid = grouped.get(id);
    if (!bySecid || bySecid.size === 0) {
      const fallback = defaults.get(id);
      if (fallback) baskets.set(id, fallback);
      continue;
    }
    const legs: BasketLeg[] = [...bySecid.values()].map((entry) => ({
      secid: entry.secid,
      market: "lot",
      weight: 1 / bySecid.size,
      priceRub: entry.priceRub,
      lotSize: 1,
      title: entry.secid,
    }));
    baskets.set(id, { assetClass: id, legs });
  }
  return baskets;
}
