/**
 * @fileoverview Request parsing and buy-instrument lookup for rebalance routes
 * (split from portfolio-rebalance.ts to keep both modules under the size limit).
 */

import { isRecord } from "./http";
import { StoreError } from "./portfolio-errors";
import { getValuation } from "./portfolio-valuation";
import { fetchSecurityQuote, type MarketKind } from "./portfolio-prices";
import type { listLots } from "./portfolio-store";
import { ASSET_ORDER } from "../src/shared/advisor-portfolio";
import type { RebalanceOrder } from "../src/shared/portfolio-rebalance";
import type { AssetClassId } from "../src/shared/advisor-types";

export const DEFAULT_INSTRUMENTS: Partial<Record<AssetClassId, { secid: string; market: MarketKind }>> = {
  money_market: { secid: "LQDT", market: "shares" },
  index_equities: { secid: "TMOS", market: "shares" },
  gold: { secid: "GLDRUB_TOM", market: "currency" },
  ofz_pd_ladder: { secid: "SU26242RMFS6", market: "bonds" },
};

export interface Representative {
  secid: string;
  title: string;
  priceRub: number;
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
  for (const [id, instrument] of Object.entries(DEFAULT_INSTRUMENTS)) {
    if (map.has(id) || !instrument) continue;
    const quote = await fetchSecurityQuote(instrument.secid, instrument.market);
    if (!quote) continue;
    const face = quote.faceValue ?? 1_000;
    const priceRub = instrument.market === "bonds" ? (face * quote.price) / 100 : quote.price;
    map.set(id, { secid: instrument.secid, title: quote.shortName ?? instrument.secid, priceRub });
  }
  return map;
}
