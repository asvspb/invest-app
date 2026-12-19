/**
 * @fileoverview Pure normalization of MOEX ISS bond responses.
 * No fetch, no Express: usable by the server and covered by Vitest (TD-60: +NEXTCOUPON).
 */

import {
  cell, normalizeFaceUnit, readTable,
  toIsoDate, toNumber, toText, type IssTable,
} from "./bond-moex-raw";
import type { FloaterBenchmark } from "./floater-benchmark";

export { mergeBondizationPages, normalizeFaceUnit } from "./bond-moex-raw";
export { parseBondSearch } from "./bond-moex-search";
export type { BondSearchItem, BondSearchResponse } from "./bond-moex-search";

export interface BondCouponItem {
  /** Payment date, YYYY-MM-DD. */
  date: string;
  /** Coupon per bond, ₽. */
  valueRub: number;
  /** Coupon per bond in face-value currency (ISS `value`); filled for FX bonds only. */
  valueFx?: number;
}

export interface BondIssDetails {
  secid: string;
  isin: string | null;
  shortName: string;
  name: string;
  boardId: string | null;
  faceValue: number;
  /** ISS BONDTYPE (e.g. "Облигация с фиксированным (известным) купоном"). */
  bondType: string | null;
  /** Normalized face-value currency: "RUB" | "USD" | "CNY" | ... */
  faceUnit: string;
  /** ISS CURRENCYID of the board ("SUR" | "USD" | ...); ruble settlement when SUR/RUB. */
  currencyId: string | null;
  /** Bonds per lot on the primary board (>= 1). */
  lotSize: number;
  pricePercent: number | null;
  priceSource: "LAST" | "MARKETPRICE" | "PREVPRICE" | "PREVWAPRICE" | null;
  quoteTime: string | null;
  accruedInt: number;
  /** ISS YIELD, % (null when no quote). */
  yieldPercent: number | null;
  /** ISS COUPONPERCENT (annual coupon rate, %). */
  couponPercent: number | null;
  /** ISS COUPONPERIOD in days. */
  couponPeriodDays: number | null;
  matDate: string | null;
  offerDate: string | null;
  coupons: BondCouponItem[];
  /** Даты всех строк /bondization (включая неизвестные суммы) — факт ISS для календаря ОФЗ-ПК. */
  couponDates?: string[];
  hasAmortization: boolean;
  hasUnknownCoupons: boolean;
  lastCouponDate: string | null;
  /** ISS NEXTCOUPON (факт; сумма может быть ещё не зафиксирована). */
  nextCouponDate?: string | null;
  /** ISS COUPONVALUE ближайшего купона (null — не зафиксирован). */
  nextCouponValue?: number | null;
  /** Бенчмарк флоатера из ISS description (RREFKEYR → KEY_RATE, RUONIA/RUONIA3M → RUONIA). */
  floaterBenchmark?: FloaterBenchmark | null;
  /** ISS COUPON_BENCHMARK_SPREAD, п.п. (null — не флоатер / нет description). */
  floaterSpreadPp?: number | null;
}

export interface BondDetailsResponse {
  bond: BondIssDetails;
  stale: boolean;
}

function positiveOrNull(value: unknown): number | null {
  const num = toNumber(value);
  return num !== null && num > 0 ? num : null; // COUPONVALUE 0/null = купон не зафиксирован
}

/** Pick the first positive quote; LAST wins, then ISS estimate, then previous prices. */
function pickPrice(
  securities: IssTable,
  market: IssTable | null,
  row: unknown[],
): { price: number | null; source: BondIssDetails["priceSource"] } {
  const marketCell = (name: string): unknown =>
    market === null || market.rows.length === 0
      ? null
      : cell(market.rows[0] ?? [], market.columns, name);

  const sources: Array<[BondIssDetails["priceSource"], unknown]> = [
    ["LAST", marketCell("LAST")],
    ["MARKETPRICE", marketCell("MARKETPRICE")],
    ["PREVPRICE", cell(row, securities.columns, "PREVPRICE")],
    ["PREVWAPRICE", cell(row, securities.columns, "PREVWAPRICE")],
  ];
  for (const [source, value] of sources) {
    const price = toNumber(value);
    if (price !== null && price > 0) return { price, source };
  }
  return { price: null, source: null };
}

function parseCoupons(raw: unknown, isFx: boolean): {
  coupons: BondCouponItem[];
  couponDates: string[];
  hasUnknownCoupons: boolean;
  lastCouponDate: string | null;
} {
  const table = readTable(raw, "coupons");
  if (!table) return { coupons: [], couponDates: [], hasUnknownCoupons: false, lastCouponDate: null };

  const coupons: BondCouponItem[] = [];
  const allDates: string[] = [];
  let hasUnknownCoupons = false;
  for (const row of table.rows) {
    const date = toIsoDate(cell(row, table.columns, "coupondate"));
    if (date === null) continue;
    allDates.push(date);
    const valueRub = toNumber(cell(row, table.columns, "value_rub"));
    if (isFx) {
      const valueFx = toNumber(cell(row, table.columns, "value"));
      if (valueFx === null || valueFx <= 0) { hasUnknownCoupons = true; continue; }
      coupons.push({
        date,
        valueRub: valueRub !== null && valueRub > 0 ? valueRub : 0,
        valueFx,
      });
      continue;
    }
    if (valueRub === null || valueRub <= 0) {
      hasUnknownCoupons = true;
      continue;
    }
    coupons.push({ date, valueRub });
  }
  coupons.sort((a, b) => a.date.localeCompare(b.date));
  const couponDates = [...new Set(allDates)].sort();

  return {
    coupons,
    couponDates,
    hasUnknownCoupons,
    lastCouponDate: coupons.length > 0 ? coupons[coupons.length - 1]?.date ?? null : null,
  };
}

function parseOfferDate(securities: IssTable, row: unknown[]): string | null {
  const dates = ["OFFERDATE", "PUTOPTIONDATE", "CALLOPTIONDATE"]
    .map((name) => toIsoDate(cell(row, securities.columns, name)))
    .filter((date): date is string => date !== null);
  return dates.sort()[0] ?? null;
}

function hasAmortization(raw: unknown, matDate: string | null): boolean {
  const table = readTable(raw, "amortizations");
  if (!table) return false;
  if (table.rows.length > 1) return true;
  return table.rows.some((row) => {
    const date = toIsoDate(cell(row, table.columns, "amortdate"));
    return date !== null && matDate !== null && date < matDate;
  });
}

function marketYield(market: IssTable | null): number | null {
  if (market === null || market.rows.length === 0) return null;
  const value = toNumber(cell(market.rows[0] ?? [], market.columns, "YIELD"));
  return value !== null && value > 0 ? value : null;
}

/** Map ISS COUPONPERIOD (days) to the supported 1/2/4/12 payments per year. */
export function couponsPerYearFromPeriod(periodDays: number | null): 1 | 2 | 4 | 12 | null {
  if (periodDays === null || !Number.isFinite(periodDays) || periodDays <= 0) return null;
  const perYear = 365 / periodDays;
  if (perYear < 1.5) return 1;
  if (perYear < 3) return 2;
  if (perYear < 8) return 4;
  return 12;
}

export function parseBondDetails(secRaw: unknown, bondizationRaw: unknown): BondIssDetails | null {
  const securities = readTable(secRaw, "securities");
  if (!securities || securities.rows.length === 0) return null;

  const row = securities.rows[0] ?? [];
  const market = readTable(secRaw, "marketdata");
  const { price, source } = pickPrice(securities, market, row);
  const quoteTime =
    source === "LAST" || source === "MARKETPRICE"
      ? toText(
          market === null || market.rows.length === 0
            ? null
            : cell(market.rows[0] ?? [], market.columns, "UPDATETIME"),
        )
      : null;

  const secid = toText(cell(row, securities.columns, "SECID"));
  if (secid === null) return null;

  const shortName = toText(cell(row, securities.columns, "SHORTNAME")) ?? secid;
  const matDate = toIsoDate(cell(row, securities.columns, "MATDATE"));
  const faceUnit = normalizeFaceUnit(toText(cell(row, securities.columns, "FACEUNIT")));
  const couponData = parseCoupons(bondizationRaw, faceUnit !== "RUB");

  return {
    secid,
    isin: toText(cell(row, securities.columns, "ISIN")),
    shortName,
    name: toText(cell(row, securities.columns, "SECNAME")) ?? shortName,
    boardId: toText(cell(row, securities.columns, "BOARDID")),
    faceValue: toNumber(cell(row, securities.columns, "FACEVALUE")) ?? 0,
    bondType: toText(cell(row, securities.columns, "BONDTYPE")),
    faceUnit,
    currencyId: toText(cell(row, securities.columns, "CURRENCYID")),
    lotSize: Math.max(1, toNumber(cell(row, securities.columns, "LOTSIZE")) ?? 1),
    pricePercent: price,
    priceSource: source,
    quoteTime,
    accruedInt: toNumber(cell(row, securities.columns, "ACCRUEDINT")) ?? 0,
    yieldPercent: marketYield(market),
    couponPercent: toNumber(cell(row, securities.columns, "COUPONPERCENT")),
    couponPeriodDays: toNumber(cell(row, securities.columns, "COUPONPERIOD")),
    matDate,
    offerDate: parseOfferDate(securities, row),
    coupons: couponData.coupons,
    couponDates: couponData.couponDates,
    hasAmortization: hasAmortization(bondizationRaw, matDate),
    hasUnknownCoupons: couponData.hasUnknownCoupons,
    lastCouponDate: couponData.lastCouponDate,
    nextCouponDate: toIsoDate(cell(row, securities.columns, "NEXTCOUPON")),
    nextCouponValue: positiveOrNull(cell(row, securities.columns, "COUPONVALUE")),
  };
}
