/**
 * @fileoverview Portfolio valuation and live G8 (iteration 3a, §2–3).
 * Pure assembly is exported for tests; the route only wires DB, ISS and CBR.
 */

import type { Express, Request, Response } from "express";
import { getDb } from "./db";
import { listLots, type LotRow } from "./portfolio-store";
import {
  fetchAdv,
  fetchCbrGoldRate,
  fetchFxRates,
  fetchSecurityQuote,
  type AdvResult,
  type MarketKind,
  type SecurityQuote,
} from "./portfolio-prices";
import { evaluateG8, type G8Result } from "./portfolio-g8";
import { ASSET_PARAMS } from "../src/shared/portfolio-presets";
import type { AssetClassId } from "../src/shared/advisor-types";

export { evaluateG8, type G8Position, type G8Result, type G8Status } from "./portfolio-g8";

export type PriceSource = "moex_iss" | "cbr_metal" | "cost_basis";
const STALE_DAYS = 5;
const DEFAULT_FACE = 1_000;
const MS_PER_DAY = 86_400_000;

export interface LotValuation {
  lotId: number;
  secid: string;
  quantity: number;
  priceRub: number;
  valueRub: number;
  priceSource: PriceSource;
  currency: string;
  fxRateUsed: number;
  asOf: string;
  stale: boolean;
  /** Weighted duration of the bond sleeve, years; null when no bond quote. */
  durationYears: number | null;
}

export interface ValuationResponse {
  asOfDate: string;
  lots: LotValuation[];
  totals: { marketValueRub: number; costBasisRub: number; pnlRub: number };
  byClass: Record<string, { valueRub: number; share: number }>;
  stale: boolean;
  durationYears: number | null;
  g8: G8Result;
}

export interface LotSource {
  id: number;
  secid: string;
  assetClass: string;
  quantity: number;
  avgBuyPrice: number;
  faceValue: number | null;
}

function tradingDaysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return 0;
  let days = 0;
  for (let time = from + MS_PER_DAY; time <= to; time += MS_PER_DAY) {
    const weekday = new Date(time).getUTCDay();
    if (weekday !== 0 && weekday !== 6) days += 1;
  }
  return days;
}

function fxFor(currency: string, rates: Record<string, number>): number | null {
  if (currency === "SUR" || currency === "RUB") return 1;
  const rate = rates[currency];
  return typeof rate === "number" && rate > 0 ? rate : null;
}

const unitPriceRound = (value: number): number => Math.round(value * 100) / 100;

/** Missing/unconvertible quote degrades to cost basis instead of throwing. */
export function valueLot(
  lot: LotSource,
  quote: SecurityQuote | null,
  rates: Record<string, number>,
  today: string,
): LotValuation {
  const costBasis = lot.quantity * lot.avgBuyPrice;
  if (lot.assetClass === "bank_deposits") {
    // Deposits are valued at principal by design (spec §0 #3): cost basis is not stale.
    return {
      lotId: lot.id, secid: lot.secid, quantity: lot.quantity,
      priceRub: lot.avgBuyPrice, valueRub: costBasis, priceSource: "cost_basis",
      currency: "RUB", fxRateUsed: 1, asOf: today, stale: false, durationYears: null,
    };
  }
  if (!quote) {
    return {
      lotId: lot.id, secid: lot.secid, quantity: lot.quantity,
      priceRub: lot.avgBuyPrice, valueRub: costBasis, priceSource: "cost_basis",
      currency: "RUB", fxRateUsed: 1, asOf: today, stale: true, durationYears: null,
    };
  }
  const currency = quote.faceUnit === "SUR" ? "RUB" : quote.faceUnit;
  const fx = fxFor(currency, rates);
  if (fx === null) {
    return {
      lotId: lot.id, secid: lot.secid, quantity: lot.quantity,
      priceRub: lot.avgBuyPrice, valueRub: costBasis, priceSource: "cost_basis",
      currency, fxRateUsed: 1, asOf: today, stale: true, durationYears: null,
    };
  }
  const isBond = quote.market === "bonds";
  const face = quote.faceValue ?? lot.faceValue ?? DEFAULT_FACE;
  const unitRub = (isBond ? (face * quote.price) / 100 : quote.price) * fx;
  return {
    lotId: lot.id,
    secid: lot.secid,
    quantity: lot.quantity,
    priceRub: unitPriceRound(unitRub),
    valueRub: unitPriceRound(unitRub * lot.quantity),
    priceSource: quote.priceSource ?? "moex_iss",
    currency,
    fxRateUsed: fx,
    asOf: quote.asOf,
    stale: tradingDaysBetween(quote.asOf, today) > STALE_DAYS,
    durationYears: isBond && quote.durationDays != null ? quote.durationDays / 365 : null,
  };
}

export interface ValuationInput {
  lots: LotSource[];
  quotes: Map<string, SecurityQuote | null>;
  advs: Map<string, AdvResult | null>;
  rates: Record<string, number>;
  today: string;
}

export function buildValuation(input: ValuationInput): ValuationResponse {
  const valuations = input.lots.map((lot) => valueLot(
    lot, input.quotes.get(lot.secid) ?? null, input.rates, input.today,
  ));
  const marketValueRub = valuations.reduce((sum, item) => sum + item.valueRub, 0);
  const costBasisRub = input.lots.reduce((sum, lot) => sum + lot.quantity * lot.avgBuyPrice, 0);
  const classTotals = new Map<string, number>();
  input.lots.forEach((lot, index) => {
    const value = valuations[index]?.valueRub ?? 0;
    classTotals.set(lot.assetClass, (classTotals.get(lot.assetClass) ?? 0) + value);
  });
  const byClass: Record<string, { valueRub: number; share: number }> = {};
  for (const [id, value] of classTotals) {
    byClass[id] = { valueRub: value, share: marketValueRub > 0 ? value / marketValueRub : 0 };
  }
  let durationSum = 0;
  let durationWeight = 0;
  input.lots.forEach((lot, index) => {
    const value = valuations[index]?.valueRub ?? 0;
    const quoted = valuations[index]?.durationYears;
    const fallback = ASSET_PARAMS[lot.assetClass as AssetClassId]?.durationYears ?? 0;
    durationSum += (quoted ?? fallback) * value;
    durationWeight += value;
  });
  return {
    asOfDate: input.today,
    lots: valuations,
    totals: {
      marketValueRub,
      costBasisRub,
      pnlRub: marketValueRub - costBasisRub,
    },
    byClass,
    stale: valuations.some((item) => item.stale),
    durationYears: durationWeight > 0 ? durationSum / durationWeight : null,
    g8: evaluateG8(input.lots, valuations, input.quotes, input.advs),
  };
}

function marketFor(lot: LotSource): MarketKind {
  if (lot.assetClass === "gold") return lot.secid === "GLDRUB_TOM" ? "currency" : "shares";
  if (lot.assetClass === "index_equities" || lot.assetClass === "money_market") return "shares";
  return "bonds";
}

const toSource = (lot: LotRow): LotSource => ({
  id: lot.id,
  secid: lot.secid,
  assetClass: lot.asset_class,
  quantity: lot.quantity,
  avgBuyPrice: lot.avg_buy_price,
  faceValue: lot.face_value,
});

let valuationPromise: Promise<ValuationResponse> | null = null;

/** Shared valuation used by the route, the planner and events; ?refresh deduped. */
export async function getValuation(refresh = false): Promise<ValuationResponse> {
  if (refresh && valuationPromise) return valuationPromise;
  const run = (async (): Promise<ValuationResponse> => {
    const lots = listLots(getDb(), "open").map(toSource);
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
    const secids = [...new Set(lots.filter((lot) => lot.assetClass !== "bank_deposits").map((lot) => lot.secid))];
    const rates = await fetchFxRates();
    const quotes = new Map<string, SecurityQuote | null>();
    const advs = new Map<string, AdvResult | null>();
    await Promise.all(secids.map(async (secid) => {
      const lot = lots.find((item) => item.secid === secid)!;
      const market = marketFor(lot);
      let quote = await fetchSecurityQuote(secid, market, refresh);
      if (!quote && secid === "GLDRUB_TOM") {
        const gold = await fetchCbrGoldRate();
        if (gold) {
          quote = {
            secid, market: "currency", boardId: "CBR", shortName: "Золото, учётная цена ЦБ",
            price: gold.price, live: false, asOf: gold.asOf, faceValue: null,
            lotSize: 1, faceUnit: "SUR", priceSource: "cbr_metal",
          };
        }
      }
      quotes.set(secid, quote);
      advs.set(secid, await fetchAdv(secid, quote?.market ?? market, refresh));
    }));
    return buildValuation({ lots, quotes, advs, rates, today });
  })();
  if (!refresh) return run;
  valuationPromise = run.finally(() => { valuationPromise = null; });
  return valuationPromise;
}

export function registerPortfolioValuationRoutes(app: Express): void {
  app.get("/api/portfolio/valuation", async (req: Request, res: Response) => {
    const refresh = req.query.refresh === "1" || req.query.refresh === "true";
    try {
      res.json(await getValuation(refresh));
    } catch (error) {
      console.error("portfolio valuation failed:", (error as Error).message);
      res.status(500).json({ error: "valuation_failed" });
    }
  });

  app.get("/api/portfolio/liquidity", async (req: Request, res: Response) => {
    const refresh = req.query.refresh === "1" || req.query.refresh === "true";
    const raw = typeof req.query.secids === "string" ? req.query.secids : "";
    const secids = raw.split(",").map((item) => item.trim().toUpperCase()).filter(Boolean).slice(0, 50);
    try {
      const lots = listLots(getDb(), "open").map(toSource);
      const rows = await Promise.all(secids.map(async (secid) => {
        const lot = lots.find((item) => item.secid === secid);
        const market = lot ? marketFor(lot) : "bonds";
        return { secid, adv: await fetchAdv(secid, market, refresh) };
      }));
      res.json({ liquidity: rows });
    } catch (error) {
      console.error("portfolio liquidity failed:", (error as Error).message);
      res.status(500).json({ error: "liquidity_failed" });
    }
  });
}

export type { AdvResult, SecurityQuote };
