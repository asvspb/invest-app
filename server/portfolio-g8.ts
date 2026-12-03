/**
 * @fileoverview Live G8 (iteration 3a, §3): liquidity/issuer screening for actual lots.
 * Empty or deposit-only portfolios are UNVERIFIED, never a vacuous PASS.
 */

import type { AdvResult, SecurityQuote } from "./portfolio-prices";
import type { LotSource, LotValuation } from "./portfolio-valuation";

export type G8Status = "PASS" | "FAIL" | "UNVERIFIED";
const ADV_LIMIT = 0.10;

export interface G8Position {
  secid: string;
  valueRub: number;
  advRub: number | null;
  ratio: number | null;
  status: "PASS" | "FAIL" | "UNVERIFIED";
  reason: string;
}

export interface G8Result {
  status: G8Status;
  reasons: string[];
  positions: G8Position[];
  checkedLots: number;
}

/** G8 for the actual portfolio; positions aggregate by secid across all accounts. */
export function evaluateG8(
  lots: LotSource[],
  valuations: LotValuation[],
  quotes: Map<string, SecurityQuote | null>,
  advs: Map<string, AdvResult | null>,
): G8Result {
  const tradable = lots.filter((lot) => lot.assetClass !== "bank_deposits" && lot.secid);
  if (tradable.length === 0) {
    return { status: "UNVERIFIED", reasons: ["нет открытых торгуемых лотов"], positions: [], checkedLots: 0 };
  }
  const bySecid = new Map<string, number>();
  for (const valuation of valuations) {
    const lot = tradable.find((item) => item.id === valuation.lotId);
    if (!lot) continue;
    bySecid.set(lot.secid, (bySecid.get(lot.secid) ?? 0) + valuation.valueRub);
  }

  let fail = false;
  let unverified = false;
  const reasons: string[] = [];
  const positions: G8Position[] = [];
  for (const [secid, valueRub] of bySecid) {
    const quote = quotes.get(secid) ?? null;
    if (!quote) {
      fail = true;
      reasons.push(`${secid}: лот не найден на ISS`);
      positions.push({ secid, valueRub, advRub: null, ratio: null, status: "FAIL", reason: "not_on_iss" });
      continue;
    }
    const adv = advs.get(secid) ?? null;
    if (!adv) {
      unverified = true;
      reasons.push(`${secid}: ADV недоступен`);
      positions.push({ secid, valueRub, advRub: null, ratio: null, status: "UNVERIFIED", reason: "no_adv" });
      continue;
    }
    if (adv.stale) {
      unverified = true;
      reasons.push(`${secid}: мало дней истории ADV (${adv.days})`);
    }
    const ratio = adv.advRub > 0 ? valueRub / adv.advRub : Number.POSITIVE_INFINITY;
    const status: G8Position["status"] = ratio > ADV_LIMIT ? "FAIL" : adv.stale ? "UNVERIFIED" : "PASS";
    if (status === "FAIL") {
      fail = true;
      reasons.push(`${secid}: позиция ${(ratio * 100).toFixed(1)} % ADV > 10 %`);
    }
    positions.push({ secid, valueRub, advRub: adv.advRub, ratio, status, reason: status.toLowerCase() });
  }
  const tradableIds = new Set(tradable.map((lot) => lot.id));
  const stalePrices = valuations.some((item) => (
    tradableIds.has(item.lotId) && item.priceSource !== "cost_basis" && item.stale
  )) || valuations.some((item) => (
    tradableIds.has(item.lotId) && item.priceSource === "cost_basis"
  ));
  if (stalePrices) {
    unverified = true;
    reasons.push("есть устаревшие цены или оценка по цене покупки");
  }
  const status: G8Status = fail ? "FAIL" : unverified ? "UNVERIFIED" : "PASS";
  return { status, reasons, positions, checkedLots: tradable.length };
}
