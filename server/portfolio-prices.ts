/**
 * @fileoverview MOEX ISS quotes and ADV for portfolio valuation (iteration 3a, §2–3).
 * Prices are fetched server-side; a missing quote never throws, it degrades to cost basis.
 */

import { fetchWithTimeout, isRecord } from "./http";
import { parseCbrMetallXml, parseCbrXml } from "./cbr-parse";

export type MarketKind = "bonds" | "shares" | "currency";

export interface SecurityQuote {
  secid: string;
  market: MarketKind;
  boardId: string;
  shortName: string | null;
  /** Bonds: percent of face; shares/funds: rubles per unit. */
  price: number;
  /** True when LAST/MARKETPRICE came from the live session. */
  live: boolean;
  asOf: string;
  faceValue: number | null;
  /** ISS LOTSIZE (default 1): instruments trade in whole multiples of this. */
  lotSize: number;
  /** ISS FACEUNIT, e.g. "SUR", "USD", "EUR", "CNY". */
  faceUnit: string;
  /** ISS DURATION in days (bonds); null for non-bond instruments. */
  durationDays?: number | null;
  priceSource?: "moex_iss" | "cbr_metal";
}

export interface AdvResult {
  secid: string;
  advRub: number;
  days: number;
  asOfDate: string;
  stale: boolean;
}

const ISS_ROOT = "http://iss.moex.com/iss";
const PREFERRED_BOARDS: Record<MarketKind, string[]> = {
  bonds: ["TQCB", "TQIR", "TQOB", "TQTC"],
  shares: ["TQTF", "TQBR"],
  currency: ["CETS"],
};
const MARKET_PATH: Record<MarketKind, string> = {
  bonds: "engines/stock/markets/bonds",
  shares: "engines/stock/markets/shares",
  currency: "engines/currency/markets/selt",
};
const ISSUE_TTL_MS = 15 * 60 * 1000;
const ADV_DAYS = 60;
const ADV_MIN_DAYS = 20;
const ADV_LOOKBACK_DAYS = 120;
const ADV_PAGE = 100;
const ADV_MAX_PAGES = 30;
const FX_TTL_MS = 60 * 60 * 1000;
const MS_PER_DAY = 86_400_000;

const quoteCache = new Map<string, { quote: SecurityQuote; ts: number }>();
const advCache = new Map<string, { adv: AdvResult; ts: number }>();
let fxCache: { rates: Record<string, number>; ts: number } | null = null;

function mskToday(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

function num(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

interface IssTable { columns: string[]; rows: Array<Record<string, unknown>> }

function readTable(raw: unknown, key: string): IssTable | null {
  if (!isRecord(raw) || !isRecord(raw[key])) return null;
  const block = raw[key];
  const { columns, data } = block;
  if (!Array.isArray(columns) || !Array.isArray(data)) return null;
  const names = columns.filter((name): name is string => typeof name === "string");
  const rows: Array<Record<string, unknown>> = [];
  for (const row of data) {
    if (!Array.isArray(row)) continue;
    const record: Record<string, unknown> = {};
    names.forEach((name, i) => { record[name] = row[i]; });
    rows.push(record);
  }
  return { columns: names, rows };
}

/**
 * Bonds are quoted in the nominal currency (FACEUNIT); shares/currency in CURRENCYID.
 * GLDRUB_TOM has FACEUNIT="GLD" on CETS but trades in rubles (CURRENCYID="RUB").
 */
export function resolveQuoteCurrency(market: MarketKind, faceUnit: unknown, currencyId: unknown): string {
  const raw = market === "bonds"
    ? (typeof faceUnit === "string" ? faceUnit : "SUR")
    : (typeof currencyId === "string" ? currencyId : "RUB");
  return raw === "SUR" ? "RUB" : raw;
}

function priceOf(row: Record<string, unknown>, preferPrev: boolean): number | null {  const last = num(row.LAST);
  const market = num(row.MARKETPRICE);
  const prev = num(row.PREVPRICE) ?? num(row.PREVWAPRICE);
  return preferPrev ? prev : last ?? market ?? prev;
}

async function fetchQuoteForMarket(secid: string, market: MarketKind): Promise<SecurityQuote | null> {
  const url = `${ISS_ROOT}/${MARKET_PATH[market]}/securities/${encodeURIComponent(secid)}.json`
    + "?iss.meta=off&iss.only=securities,marketdata";
  const response = await fetchWithTimeout(url);
  if (!response.ok) return null;
  const raw = await response.json();
  const securities = readTable(raw, "securities");
  const marketdata = readTable(raw, "marketdata");
  if (!securities) return null;

  const mdByBoard = new Map<string, Record<string, unknown>>();
  for (const row of marketdata?.rows ?? []) {
    const board = typeof row.BOARDID === "string" ? row.BOARDID : "";
    if (board) mdByBoard.set(board, row);
  }

  const preferred = PREFERRED_BOARDS[market];
  const candidates = securities.rows
    .map((row) => ({
      row,
      board: typeof row.BOARDID === "string" ? row.BOARDID : "",
      md: mdByBoard.get(typeof row.BOARDID === "string" ? row.BOARDID : "") ?? {},
    }))
    .filter((item) => item.board.length > 0);
  const ordered = [
    ...candidates.filter((item) => preferred.includes(item.board)),
    ...candidates.filter((item) => !preferred.includes(item.board)),
  ];
  for (const item of ordered) {
    const live = num(item.md.LAST) ?? num(item.md.MARKETPRICE);
    const price = live ?? priceOf(item.row, true);
    if (price === null) continue;
    const asOf = live !== null ? mskToday() : (typeof item.row.PREVDATE === "string" ? item.row.PREVDATE : "");
    if (!asOf) continue;
    return {
      secid,
      market,
      boardId: item.board,
      shortName: typeof item.row.SHORTNAME === "string" ? item.row.SHORTNAME : null,
      price,
      live: live !== null,
      asOf,
      faceValue: num(item.row.FACEVALUE),
      lotSize: Math.max(1, Math.round(num(item.row.LOTSIZE) ?? 1)),
      faceUnit: resolveQuoteCurrency(market, item.row.FACEUNIT, item.row.CURRENCYID),
      durationDays: num(item.md.DURATION) ?? num(item.row.DURATION),
    };
  }
  return null;
}

/** Tries bonds first unless the caller prefers shares; cached for 15 minutes. */
export async function fetchSecurityQuote(
  secid: string,
  preferred?: MarketKind,
  refresh = false,
): Promise<SecurityQuote | null> {
  const key = `${preferred ?? "auto"}:${secid}`;
  const cached = quoteCache.get(key);
  if (!refresh && cached && Date.now() - cached.ts < ISSUE_TTL_MS) return cached.quote;
  const order: MarketKind[] = preferred === "currency"
    ? ["currency"]
    : preferred === "shares" ? ["shares", "bonds"] : ["bonds", "shares"];
  for (const market of order) {
    try {
      const quote = await fetchQuoteForMarket(secid, market);
      if (quote) {
        quoteCache.set(key, { quote, ts: Date.now() });
        return quote;
      }
    } catch (error) {
      console.error(`portfolio quote failed (${secid}, ${market}):`, (error as Error).message);
    }
  }
  return null;
}

function dayOffsetIso(days: number): string {
  return new Date(Date.now() - days * MS_PER_DAY).toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

/**
 * Average daily ruble turnover over the last 60 trading days; stale when fewer than 20.
 * // shortcut: TD-26 — history of the currency market (CETS) has no VALUE column, so
 * // GLDRUB_TOM ADV is unavailable and its G8 stays UNVERIFIED → docs/tech-debt.md
 */
export async function fetchAdv(secid: string, market: MarketKind, refresh = false): Promise<AdvResult | null> {
  const key = `${market}:${secid}`;
  const cached = advCache.get(key);
  if (!refresh && cached && Date.now() - cached.ts < ISSUE_TTL_MS) return cached.adv;
  const from = dayOffsetIso(ADV_LOOKBACK_DAYS);
  const till = mskToday();
  const byDate = new Map<string, number>();
  try {
    for (let page = 0; page < ADV_MAX_PAGES; page += 1) {
      const url = `${ISS_ROOT}/history/${MARKET_PATH[market]}/securities/${encodeURIComponent(secid)}.json`
        + `?from=${from}&till=${till}&history.columns=TRADEDATE,VALUE&iss.meta=off&start=${page * ADV_PAGE}`;
      const response = await fetchWithTimeout(url);
      if (!response.ok) return null;
      const table = readTable({ history: (await response.json())?.history }, "history");
      if (!table) return null;
      for (const row of table.rows) {
        const date = typeof row.TRADEDATE === "string" ? row.TRADEDATE : "";
        const value = num(row.VALUE);
        if (!date || value === null) continue;
        byDate.set(date, (byDate.get(date) ?? 0) + value);
      }
      if (table.rows.length < ADV_PAGE) break;
    }
  } catch (error) {
    console.error(`portfolio ADV failed (${secid}):`, (error as Error).message);
    return null;
  }
  const adv = aggregateAdv(secid, [...byDate.entries()].map(([date, value]) => ({ date, value })));
  if (adv) advCache.set(key, { adv, ts: Date.now() });
  return adv;
}

/** Average daily turnover over the last 60 trading days; stale when fewer than 20. */
export function aggregateAdv(
  secid: string,
  rows: Array<{ date: string; value: number }>,
): AdvResult | null {
  const byDate = new Map<string, number>();
  for (const row of rows) {
    if (!row.date || !Number.isFinite(row.value)) continue;
    byDate.set(row.date, (byDate.get(row.date) ?? 0) + row.value);
  }
  const dates = [...byDate.keys()].sort().slice(-ADV_DAYS);
  if (dates.length === 0) return null;
  const total = dates.reduce((sum, date) => sum + (byDate.get(date) ?? 0), 0);
  return {
    secid,
    advRub: total / dates.length,
    days: dates.length,
    asOfDate: dates[dates.length - 1] ?? "",
    stale: dates.length < ADV_MIN_DAYS,
  };
}

/** CBR gold accounting price (rubles per gram) as the fallback for GLDRUB_TOM. */
export async function fetchCbrGoldRate(): Promise<{ price: number; asOf: string } | null> {
  const today = new Date().toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" });
  try {
    const url = `https://www.cbr.ru/scripts/XML_metall.asp?date_req1=${today}&date_req2=${today}`;
    const response = await fetchWithTimeout(url);
    if (!response.ok) return null;
    const parsed = parseCbrMetallXml(await response.text());
    const price = parsed.metals.Au;
    if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) return null;
    const asOf = parsed.date && /^\d{2}\.\d{2}\.\d{4}$/.test(parsed.date)
      ? `${parsed.date.slice(6)}-${parsed.date.slice(3, 5)}-${parsed.date.slice(0, 2)}`
      : mskToday();
    return { price, asOf };
  } catch (error) {
    console.error("CBR gold rate failed:", (error as Error).message);
    return null;
  }
}

/** CBR daily rates (rubles per unit); empty object when unavailable. */
export async function fetchFxRates(): Promise<Record<string, number>> {
  if (fxCache && Date.now() - fxCache.ts < FX_TTL_MS) return fxCache.rates;
  try {
    const today = new Date().toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" });
    const url = `https://www.cbr.ru/scripts/XML_daily.asp?date_req=${today}`;
    const response = await fetchWithTimeout(url);
    if (!response.ok) return fxCache?.rates ?? {};
    const parsed = parseCbrXml(await response.text(), today);
    fxCache = { rates: parsed.rates, ts: Date.now() };
    return parsed.rates;
  } catch (error) {
    console.error("portfolio FX rates failed:", (error as Error).message);
    return fxCache?.rates ?? {};
  }
}
