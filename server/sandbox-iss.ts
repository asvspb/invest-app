/**
 * @fileoverview Cached MOEX ISS & CBR resolver for Sandbox search and ticker specs.
 * Uses loadCached (TTL 15m quotes / 60m dividends & CBR), HTTP ISS, stale fallback.
 */

import { fetchWithTimeout } from "./http";
import { getDb } from "./db";
import { loadDividends } from "./chart-dividends";
import { getCachedKeyRate } from "./key-rate-state";
import { fetchCbrGoldRate, fetchFxRates } from "./portfolio-prices";
import { pickBoardRow, pickIssPrice, resolveSandboxBond } from "./sandbox-bond-iss";
import { loadCached, type LoadedBoard } from "./screener-iss";
import { cell, num, readIssTable, txt } from "./screener-parse";
import { buildExpectedReturns, muInputsFor } from "../src/shared/portfolio-mu";
import { FUND_PASSPORTS } from "../src/shared/screener-registry";
import type {
  SandboxInstrumentKind,
  SandboxResolveResponse,
  SandboxSearchItem,
  SandboxSecuritySpec,
} from "../src/shared/sandbox-types";
import type { AssetClassId } from "../src/shared/advisor-types";

const ISS_ROOT = "http://iss.moex.com/iss";
const QUOTE_TTL_MS = 15 * 60_000;
const SEARCH_TTL_MS = 10 * 60_000;
const DEFAULT_DIV_YIELD_PCT = 6.0;
const PREFERRED_SHARE_BOARDS = ["TQTF", "TQBR"];
const ALLOWED_SEARCH_GROUPS = new Set(["stock_bonds", "stock_shares", "stock_etf_ppif", "stock_ppif"]);
const BOND_SECID_RE = /^(?:SU2|RU000)/i;

function mskToday(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

async function fetchIssJson(path: string): Promise<unknown> {
  const resp = await fetchWithTimeout(`${ISS_ROOT}${path}`);
  if (!resp.ok) throw new Error(`MOEX ISS HTTP ${resp.status}`);
  return resp.json();
}

/** Дивдоходность за 12 мес. по дивидендам dohod.ru (пост-сплитовая шкала); пусто → фолбэк 6 %. */
export function dividendYieldFromDividends(
  dividends: ReadonlyArray<{ registryCloseDate: string; value: number; currency: string }>,
  priceRub: number,
  asOfDate: string,
): number {
  if (priceRub <= 0) return DEFAULT_DIV_YIELD_PCT;
  const yearAgoMs = Date.parse(asOfDate) - 365 * 86_400_000;
  const sum = dividends.reduce((acc, d) => {
    const cur = d.currency.toUpperCase();
    if ((cur !== "RUB" && cur !== "SUR") || !d.registryCloseDate || !(d.value > 0)) return acc;
    return Date.parse(d.registryCloseDate) >= yearAgoMs ? acc + d.value : acc;
  }, 0);
  if (sum <= 0) return DEFAULT_DIV_YIELD_PCT;
  return Number(Math.min(18, Math.max(0, (sum / priceRub) * 100)).toFixed(2));
}

async function loadEquityDivYield(secid: string, priceRub: number, asOfDate: string, refresh: boolean): Promise<number> {
  if (priceRub <= 0) return DEFAULT_DIV_YIELD_PCT;
  try {
    const res = await loadDividends(getDb(), `${secid}.TQBR`, { refresh });
    if (!res.supported) return DEFAULT_DIV_YIELD_PCT;
    return dividendYieldFromDividends(res.dividends, priceRub, asOfDate);
  } catch {
    return DEFAULT_DIV_YIELD_PCT;
  }
}

async function resolveSpotGold(cbrGold: number | null, refresh: boolean): Promise<{ spec: SandboxSecuritySpec; stale: boolean }> {
  const loaded = await loadCached("sbx:spot:GLDRUB_TOM", async () => {
    const raw = await fetchIssJson(
      "/engines/currency/markets/selt/boards/CETS/securities/GLDRUB_TOM.json?iss.meta=off&iss.only=securities,marketdata",
    ).catch(() => null);
    const secTbl = raw ? readIssTable(raw, "securities") : null;
    const mdTbl = raw ? readIssTable(raw, "marketdata") : null;
    const sec = secTbl?.rows[0] ?? [];
    const md = mdTbl?.rows[0] ?? [];
    const issPrice = secTbl ? pickIssPrice(sec, secTbl.columns, md, mdTbl?.columns ?? []) : null;
    const price = issPrice ?? cbrGold;
    if (price === null || price <= 0) throw new Error("Gold spot unavailable");
    const lotSize = (secTbl ? num(cell(sec, secTbl.columns, "LOTSIZE")) : null) ?? 1;
    return { price, lotSize: Math.max(1, lotSize) };
  }, refresh, QUOTE_TTL_MS);

  const { price, lotSize } = loaded.data;
  return {
    stale: loaded.stale,
    spec: {
      secid: "GLDRUB_TOM",
      isin: null,
      shortName: "Золото (GLDRUB_TOM)",
      kind: "spot_gold",
      assetClass: "gold",
      boardId: "CETS",
      lotSize,
      currency: "RUB",
      fxToRub: 1,
      cleanPriceRub: price,
      accruedIntRub: 0,
      dirtyLotCostRub: price * lotSize,
      faceValueNative: 0,
      matDate: null,
      offerDate: null,
      ytmPercent: null,
      couponsNative: [],
      amortizationsNative: [],
      terPercent: 0,
      dividendYieldPercent: 0,
      expectedTotalReturnPercent: null,
      ldvEligible: false,
      spotGoldArt217Exempt: true,
      iis3BrokerWarningRu:
        "Секция CETS (GLDRUB_TOM) технически недоступна на ИИС-3 у большинства брокеров РФ — рекомендуется БС (0 % НДФЛ после 3 лет по п. 17.1 ст. 217 НК РФ)",
    },
  };
}

async function resolveShareOrFund(
  secid: string,
  asOfDate: string,
  equityMuPct: number,
  corpMuPct: number,
  refresh: boolean,
): Promise<{ spec: SandboxSecuritySpec | null; stale: boolean }> {
  const loaded = await loadCached(`sbx:sh:${secid}`, () => fetchIssJson(
    `/engines/stock/markets/shares/securities/${encodeURIComponent(secid)}.json?iss.meta=off&iss.only=securities,marketdata`,
  ), refresh, QUOTE_TTL_MS);
  const secTbl = readIssTable(loaded.data, "securities");
  const mdTbl = readIssTable(loaded.data, "marketdata");
  if (!secTbl) return { spec: null, stale: loaded.stale };
  const picked = pickBoardRow(secTbl, mdTbl, PREFERRED_SHARE_BOARDS);
  if (!picked || !PREFERRED_SHARE_BOARDS.includes(picked.boardId)) return { spec: null, stale: loaded.stale };

  const price = pickIssPrice(picked.sec, secTbl.columns, picked.md, mdTbl?.columns ?? []);
  if (price === null || price <= 0) return { spec: null, stale: loaded.stale };
  const lotSize = Math.max(1, num(cell(picked.sec, secTbl.columns, "LOTSIZE")) ?? 1);
  const shortName = txt(cell(picked.sec, secTbl.columns, "SHORTNAME")) ?? secid;
  const isin = txt(cell(picked.sec, secTbl.columns, "ISIN"));
  const passport = FUND_PASSPORTS[secid];

  if (picked.boardId === "TQTF" || passport) {
    const cat = passport?.category ?? "equities";
    const kind: SandboxInstrumentKind = cat === "money_market" ? "fund_mm" : cat === "gold" ? "fund_gold" : "fund_other";
    const assetClass: AssetClassId = cat === "money_market" ? "money_market" : cat === "gold" ? "gold" : cat === "bonds" ? "corporate_bonds" : "index_equities";
    const expectedTotalReturnPercent = kind === "fund_other" ? (cat === "bonds" ? corpMuPct : equityMuPct) : null;
    return {
      stale: loaded.stale,
      spec: {
        secid, isin, shortName, kind, assetClass, boardId: picked.boardId, lotSize,
        currency: "RUB", fxToRub: 1, cleanPriceRub: price, accruedIntRub: 0,
        dirtyLotCostRub: price * lotSize, faceValueNative: 0, matDate: null, offerDate: null,
        ytmPercent: null, couponsNative: [], amortizationsNative: [],
        terPercent: passport?.terPercent ?? 1.0, dividendYieldPercent: 0,
        expectedTotalReturnPercent, ldvEligible: true, spotGoldArt217Exempt: false, iis3BrokerWarningRu: null,
      },
    };
  }

  const divYield = await loadEquityDivYield(secid, price, asOfDate, refresh);
  return {
    stale: loaded.stale,
    spec: {
      secid, isin, shortName, kind: "equity", assetClass: "index_equities", boardId: picked.boardId,
      lotSize, currency: "RUB", fxToRub: 1, cleanPriceRub: price, accruedIntRub: 0,
      dirtyLotCostRub: price * lotSize, faceValueNative: 0, matDate: null, offerDate: null,
      ytmPercent: null, couponsNative: [], amortizationsNative: [],
      terPercent: 0, dividendYieldPercent: divYield, expectedTotalReturnPercent: equityMuPct,
      ldvEligible: true, spotGoldArt217Exempt: false, iis3BrokerWarningRu: null,
    },
  };
}

export async function searchSandboxSecurities(query: string): Promise<LoadedBoard<SandboxSearchItem[]>> {
  const q = query.trim().replace(/\.[A-Za-z]{2,6}$/, "");
  if (q.length < 2) return { data: [], stale: false };
  return loadCached(`sbx:search:${q.toUpperCase()}`, async () => {
    const items: SandboxSearchItem[] = [];
    if (/^(GLD|ЗОЛОТ|GOLD)/i.test(q)) {
      items.push({ secid: "GLDRUB_TOM", shortName: "Золото (спот CETS, 1 г)", boardId: "CETS", groupRu: "Золото" });
    }
    const raw = await fetchIssJson(`/securities.json?q=${encodeURIComponent(q)}&iss.meta=off&limit=25`);
    const tbl = readIssTable(raw, "securities");
    const seen = new Set(items.map((i) => i.secid));
    for (const r of tbl?.rows ?? []) {
      const grp = txt(cell(r, tbl!.columns, "group")) ?? "";
      if (!ALLOWED_SEARCH_GROUPS.has(grp)) continue;
      if (num(cell(r, tbl!.columns, "is_traded")) !== 1) continue;
      const secid = txt(cell(r, tbl!.columns, "secid"));
      if (!secid || seen.has(secid)) continue;
      seen.add(secid);
      items.push({
        secid,
        shortName: txt(cell(r, tbl!.columns, "shortname")) ?? secid,
        boardId: txt(cell(r, tbl!.columns, "primary_boardid")),
        groupRu: grp === "stock_bonds" ? "Облигация" : (grp === "stock_ppif" || grp === "stock_etf_ppif") ? "БПИФ" : "Акция",
      });
      if (items.length >= 12) break;
    }
    return items;
  }, false, SEARCH_TTL_MS);
}

export async function resolveSandboxSpecs(secids: string[], refresh: boolean): Promise<SandboxResolveResponse> {
  const asOfDate = mskToday();
  const keyRatePercent = getCachedKeyRate();
  const [fxRates, cbrGold] = await Promise.all([fetchFxRates(), fetchCbrGoldRate().catch(() => null)]);
  const spotGoldFallback = cbrGold?.price ?? 10_000;
  const mu = buildExpectedReturns(muInputsFor({ horizonYears: 4, piRub: 0.044, keyRatePercent }));
  const equityMuPct = Number((mu.index_equities.muGross * 100).toFixed(2));
  const corpMuPct = Number((mu.corporate_bonds.muGross * 100).toFixed(2));

  const specs: Record<string, SandboxSecuritySpec> = {};
  const missingSecids: string[] = [];
  let stale = false;
  let errorCount = 0;

  await Promise.all(secids.map(async (secid) => {
    try {
      if (secid === "GLDRUB_TOM") {
        const res = await resolveSpotGold(cbrGold?.price ?? null, refresh);
        specs[secid] = res.spec;
        stale = stale || res.stale;
        return;
      }
      if (!BOND_SECID_RE.test(secid)) {
        const sh = await resolveShareOrFund(secid, asOfDate, equityMuPct, corpMuPct, refresh);
        if (sh.spec) { specs[secid] = sh.spec; stale = stale || sh.stale; return; }
      }
      const bnd = await resolveSandboxBond(secid, fxRates, spotGoldFallback, refresh);
      if (bnd.spec) { specs[secid] = bnd.spec; stale = stale || bnd.stale; return; }
      missingSecids.push(secid);
    } catch {
      errorCount += 1;
      missingSecids.push(secid);
    }
  }));

  if (Object.keys(specs).length === 0 && errorCount === secids.length) {
    throw new Error("All MOEX ISS lookups failed");
  }

  return {
    asOfDate,
    spotUsdRub: fxRates.USD ?? 80,
    spotGoldRubPerGram: specs.GLDRUB_TOM?.cleanPriceRub ?? spotGoldFallback,
    keyRatePercent,
    specs,
    missingSecids,
    stale,
  };
}
