/**
 * @fileoverview Request parsing and buy-instrument lookup for rebalance routes
 * (Batch 3 §3.4: basket execution instead of a single representative ticker).
 */

import { isRecord } from "./http";
import { StoreError } from "./portfolio-errors";
import { getValuation } from "./portfolio-valuation";
import { fetchSecurityQuote, type MarketKind } from "./portfolio-prices";
import type { listLots } from "./portfolio-store";
import { ASSET_ORDER } from "../src/shared/advisor-portfolio";
import type { RebalanceOrder } from "../src/shared/portfolio-rebalance";
import type { Basket, BasketLeg } from "../src/shared/portfolio-rebalance-basket";
import type { AssetClassId } from "../src/shared/advisor-types";

export interface Representative {
  secid: string;
  title: string;
  priceRub: number;
}

/** §3.4: покупка корзиной ног вместо одного тикера; веса — доли суммы покупки. */
const DEFAULT_BASKET_DEFS: Partial<Record<AssetClassId, Array<{ secid: string; market: MarketKind; weight: number }>>> = {
  money_market: [{ secid: "LQDT", market: "shares", weight: 1 }],
  ofz_pd_ladder: [
    { secid: "SU26242RMFS6", market: "bonds", weight: 0.5 },
    { secid: "SU26239RMFS2", market: "bonds", weight: 0.5 },
  ],
  index_equities: [
    { secid: "TMOS", market: "shares", weight: 0.5 },
    { secid: "EQMX", market: "shares", weight: 0.5 },
  ],
  gold: [{ secid: "GLDRUB_TOM", market: "currency", weight: 1 }],
};

export function defaultBasketClasses(): AssetClassId[] {
  return Object.keys(DEFAULT_BASKET_DEFS) as AssetClassId[];
}

/** Resolves default baskets with live quotes and lot sizes; legs without quotes are dropped. */
export async function defaultBaskets(): Promise<Map<AssetClassId, Basket>> {
  const baskets = new Map<AssetClassId, Basket>();
  for (const [classId, defs] of Object.entries(DEFAULT_BASKET_DEFS) as Array<[AssetClassId, NonNullable<typeof DEFAULT_BASKET_DEFS[AssetClassId]>]>) {
    const legs: BasketLeg[] = [];
    for (const def of defs) {
      const quote = await fetchSecurityQuote(def.secid, def.market);
      if (!quote) continue;
      const face = quote.faceValue ?? 1_000;
      const priceRub = def.market === "bonds" ? (face * quote.price) / 100 : quote.price;
      legs.push({
        secid: def.secid,
        market: def.market,
        weight: def.weight,
        priceRub,
        lotSize: quote.lotSize,
        title: quote.shortName ?? def.secid,
      });
    }
    if (legs.length > 0) baskets.set(classId, { assetClass: classId, legs });
  }
  return baskets;
}

export function mskToday(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

export function calendarDue(approvedAt: string): boolean {
  const approved = Date.parse(approvedAt);
  if (!Number.isFinite(approved)) return false;
  return Date.now() - approved >= 180 * 86_400_000;
}

export function parseWeights(json: string): Record<AssetClassId, number> {
  const parsed = JSON.parse(json) as Record<string, number>;
  return Object.fromEntries(ASSET_ORDER.map((id) => [id, parsed[id] ?? 0])) as Record<AssetClassId, number>;
}

export function parseCashRub(raw: unknown): number {
  if (raw === undefined) return 0;
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new StoreError(400, "cashRub must be a non-negative number");
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new StoreError(400, "cashRub must be a non-negative number");
  }
  return value;
}

export function planOrder(value: unknown): RebalanceOrder {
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

/** Legacy single-representative lookup — fallback for buy orders without secid/quantity. */
export async function representativesFor(
  lots: ReturnType<typeof listLots>,
  valuation: Awaited<ReturnType<typeof getValuation>>,
): Promise<Map<string, Representative>> {
  const map = new Map<string, Representative>();
  for (const lot of lots) {
    if (map.has(lot.asset_class)) continue;
    const priced = valuation.lots.find((item) => item.lotId === lot.id);
    map.set(lot.asset_class, { secid: lot.secid, title: lot.title, priceRub: priced?.priceRub ?? lot.avg_buy_price });
  }
  return map;
}
