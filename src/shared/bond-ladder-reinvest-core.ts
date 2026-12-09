/**
 * @fileoverview Shared primitives for ladder coupon reinvestment (stage 2):
 * constants, calendar helpers, cashflows and linear accrued interest.
 * Pure: no DOM/fetch/Date.now().
 */

import { applyProgressiveTax } from "./tax";
import { parseIsoDate } from "./bond-dates";
import type { BondCouponItem } from "./types";
import type { BondYearTax } from "./bonds-v2";
import type { CashflowPoint } from "./bond-xirr";
import type { LadderRung } from "./bond-ladder";

export const PERCENT_DIVISOR = 100, DAY_MS = 86_400_000, DAYS_PER_YEAR = 365;
export const MIN_TARGET_RUNG_DAYS = 30, MIN_REINVEST_PRICE_RUB = 1;
const DEFAULT_COUPON_PERIOD_DAYS = 182;
const LAST_DAY_OF_YEAR = "-12-31";
// shortcut: TD-34 — buffer income taxed at an effective 13% factor, same as stage 1
export const BUFFER_NET_FACTOR = 0.87;

export function positive(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function daysBetween(fromIso: string, toIso: string): number {
  const from = parseIsoDate(fromIso), to = parseIsoDate(toIso);
  return from === null || to === null ? 0 : (to - from) / DAY_MS;
}

export function taxDateFor(year: number, horizonDate: string): string {
  const yearEnd = `${year}${LAST_DAY_OF_YEAR}`;
  return yearEnd > horizonDate ? horizonDate : yearEnd;
}

export function effectPp(xirr: number | null, baseXirr: number | null): number | null {
  return xirr === null || baseXirr === null ? null : xirr - baseXirr;
}

/** Marginal NDFL on a coupon as it is credited, tracked per calendar year. */
export function marginalTax(
  yearBase: Map<number, number>, year: number, gross: number, noTax: boolean,
): number {
  const prev = yearBase.get(year) ?? 0;
  yearBase.set(year, prev + gross);
  return noTax ? 0 : applyProgressiveTax(prev + gross) - applyProgressiveTax(prev);
}

/** Coupons actually paid to the rung: positive, strictly after buy, up to maturity. */
export function activeCouponsOf(rung: LadderRung): BondCouponItem[] {
  const matDate = rung.bond.matDate;
  if (matDate === null) return [];
  return rung.bond.coupons
    .filter((coupon) => coupon.valueRub > 0 && coupon.date > rung.buyDate && coupon.date <= matDate)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export interface CouponEvent { date: string; rungIndex: number; valueRub: number; }

export function collectCouponEvents(rungs: LadderRung[]): CouponEvent[] {
  const events: CouponEvent[] = [];
  rungs.forEach((rung, rungIndex) => {
    for (const coupon of activeCouponsOf(rung)) {
      events.push({ date: coupon.date, rungIndex, valueRub: coupon.valueRub });
    }
  });
  return events.sort((a, b) => a.date.localeCompare(b.date));
}

/** Latest maturity across filled rungs; null when nothing matures. */
export function ladderHorizon(rungs: LadderRung[]): string | null {
  let horizon: string | null = null;
  for (const rung of rungs) {
    const matDate = rung.bond.matDate;
    if (matDate !== null && (horizon === null || matDate > horizon)) horizon = matDate;
  }
  return horizon;
}

/** Base cashflows: buys, coupons, redemptions and yearly NDFL. */
export function buildBaseCashflows(
  rungs: LadderRung[], yearTaxes: BondYearTax[], horizonDate: string,
): CashflowPoint[] {
  const flows: CashflowPoint[] = [];
  for (const rung of rungs) {
    const matDate = rung.bond.matDate;
    if (matDate === null) continue;
    flows.push({ date: rung.buyDate, amount: -rung.cost });
    for (const coupon of activeCouponsOf(rung)) {
      flows.push({ date: coupon.date, amount: rung.quantity * coupon.valueRub });
    }
    flows.push({ date: matDate, amount: rung.redemption });
  }
  for (const row of yearTaxes) {
    if (row.taxAmount > 0) {
      flows.push({ date: taxDateFor(row.year, horizonDate), amount: -row.taxAmount });
    }
  }
  return flows;
}

/**
 * Linear accrued interest by the neighbouring coupon dates.
 * shortcut: TD-35 — straight-line accrual, no record-date/ex-date handling
 */
export function estimateAccruedInt(coupons: BondCouponItem[], dateIso: string): number {
  const valid = coupons
    .filter((coupon) => parseIsoDate(coupon.date) !== null && coupon.valueRub > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const next = valid.find((coupon) => coupon.date > dateIso);
  if (next === undefined || valid.some((coupon) => coupon.date === dateIso)) return 0;
  const nextMs = parseIsoDate(next.date);
  const dateMs = parseIsoDate(dateIso);
  if (nextMs === null || dateMs === null) return 0;
  const prev = valid.filter((coupon) => coupon.date < dateIso).at(-1);
  let periodDays = DEFAULT_COUPON_PERIOD_DAYS;
  let elapsed = Math.max(0, periodDays - (nextMs - dateMs) / DAY_MS);
  if (prev !== undefined) {
    const prevMs = parseIsoDate(prev.date);
    if (prevMs === null) return 0;
    periodDays = (nextMs - prevMs) / DAY_MS;
    elapsed = (dateMs - prevMs) / DAY_MS;
  }
  if (periodDays <= 0) return 0;
  return next.valueRub * Math.min(1, Math.max(0, elapsed / periodDays));
}
