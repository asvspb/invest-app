/**
 * @fileoverview XIRR, price-by-yield and implied-YTM for bonds (TD-16).
 * Pure functions: no DOM/fetch/Date.now(); reused by stage 1 and stage 2.
 */

import { parseIsoDate } from "./bond-dates";
import type { BondCouponItem } from "./types";

const DAYS_PER_YEAR = 365, DAY_MS = 86_400_000, PERCENT_DIVISOR = 100;
const XIRR_MIN_RATE = -0.99, XIRR_MAX_RATE = 10, NEWTON_START_RATE = 0.15;
const MAX_NEWTON_ITER = 50, MAX_BISECT_ITER = 100, EPSILON = 1e-7, DERIV_EPSILON = 1e-12;
const BISECT_GRID: readonly number[] = [-0.99, -0.5, -0.2, 0, 0.1, 0.25, 0.5, 1, 2, 5, 10];
const YTM_MIN_PERCENT = 0, YTM_MAX_PERCENT = 200, YTM_BISECT_ITER = 80;

export interface CashflowPoint { date: string; amount: number; }
interface TimedFlow { years: number; amount: number; }

function npv(flows: TimedFlow[], rate: number): number {
  return flows.reduce((sum, flow) => sum + flow.amount / Math.pow(1 + rate, flow.years), 0);
}

function dnpv(flows: TimedFlow[], rate: number): number {
  return flows.reduce((sum, flow) => sum - (flow.years * flow.amount) / Math.pow(1 + rate, flow.years + 1), 0);
}

function newton(flows: TimedFlow[], start: number): number | null {
  let rate = start;
  for (let i = 0; i < MAX_NEWTON_ITER; i++) {
    const value = npv(flows, rate);
    if (!Number.isFinite(value)) return null;
    if (Math.abs(value) < EPSILON) return rate;
    const derivative = dnpv(flows, rate);
    if (!Number.isFinite(derivative) || Math.abs(derivative) < DERIV_EPSILON) return null;
    const next = rate - value / derivative;
    if (!Number.isFinite(next) || next <= XIRR_MIN_RATE || next >= XIRR_MAX_RATE) return null;
    rate = next;
  }
  return Math.abs(npv(flows, rate)) < EPSILON ? rate : null;
}

function bisect(flows: TimedFlow[]): number | null {
  for (let i = 0; i < BISECT_GRID.length - 1; i++) {
    const low = BISECT_GRID[i];
    const high = BISECT_GRID[i + 1];
    if (low === undefined || high === undefined) continue;
    let a: number = low;
    let b: number = high;
    let fa = npv(flows, a), fb = npv(flows, b);
    if (!Number.isFinite(fa) || !Number.isFinite(fb) || fa * fb > 0) continue;
    if (fa === 0) return a;
    for (let step = 0; step < MAX_BISECT_ITER; step++) {
      const mid = (a + b) / 2;
      const fm = npv(flows, mid);
      if (Math.abs(fm) < EPSILON) return mid;
      if (fa * fm <= 0) { b = mid; fb = fm; } else { a = mid; fa = fm; }
    }
    return (a + b) / 2;
  }
  return null;
}

/** Annualised return (%), or null when undefined. */
export function calculateXirr(cashflows: CashflowPoint[]): number | null {
  const byDate = new Map<string, number>();
  for (const point of cashflows) {
    if (parseIsoDate(point.date) === null || !Number.isFinite(point.amount) || point.amount === 0) continue;
    byDate.set(point.date, (byDate.get(point.date) ?? 0) + point.amount);
  }
  const points = [...byDate.entries()]
    .map(([date, amount]) => ({ date, amount }))
    .filter((point) => point.amount !== 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (points.length < 2) return null;
  if (!points.some((p) => p.amount < 0) || !points.some((p) => p.amount > 0)) return null;
  const first = points[0], last = points[points.length - 1];
  if (!first || !last) return null;
  const firstMs = parseIsoDate(first.date), lastMs = parseIsoDate(last.date);
  if (firstMs === null || lastMs === null || (lastMs - firstMs) / DAY_MS <= 0) return null;
  const flows: TimedFlow[] = points.map((point) => ({
    years: ((parseIsoDate(point.date) ?? firstMs) - firstMs) / DAY_MS / DAYS_PER_YEAR,
    amount: point.amount,
  }));
  const result = newton(flows, NEWTON_START_RATE) ?? bisect(flows);
  return result === null ? null : result * PERCENT_DIVISOR;
}

/** Clean price (dirty on a coupon date) of one bond, discounted by annual yield (%). */
export function priceBondByYield(
  coupons: BondCouponItem[], faceValue: number, valuationDate: string,
  annualYieldPercent: number, maturityDate: string,
): number {
  const startMs = parseIsoDate(valuationDate), matMs = parseIsoDate(maturityDate);
  if (startMs === null || matMs === null || faceValue <= 0 || matMs <= startMs) return faceValue;
  const yieldRate = Math.max(0, annualYieldPercent) / PERCENT_DIVISOR;
  let pv = 0;
  for (const item of coupons) {
    const couponMs = parseIsoDate(item.date);
    if (couponMs === null || couponMs <= startMs || item.date > maturityDate || !(item.valueRub > 0)) continue;
    pv += item.valueRub / Math.pow(1 + yieldRate, (couponMs - startMs) / DAY_MS / DAYS_PER_YEAR);
  }
  return pv + faceValue / Math.pow(1 + yieldRate, (matMs - startMs) / DAY_MS / DAYS_PER_YEAR);
}

/** Annual YTM (%) implied by a dirty purchase price, via bisection on [0, 200]. */
export function solveImpliedYtm(
  coupons: BondCouponItem[], faceValue: number, buyDate: string,
  buyDirtyPricePerBond: number, maturityDate: string,
): number | null {
  if (buyDirtyPricePerBond <= 0 || faceValue <= 0 || buyDate >= maturityDate) return null;
  const pvLow = priceBondByYield(coupons, faceValue, buyDate, YTM_MIN_PERCENT, maturityDate);
  const pvHigh = priceBondByYield(coupons, faceValue, buyDate, YTM_MAX_PERCENT, maturityDate);
  if (buyDirtyPricePerBond >= pvLow) return 0;
  if (buyDirtyPricePerBond <= pvHigh) return YTM_MAX_PERCENT;
  let lo = YTM_MIN_PERCENT, hi = YTM_MAX_PERCENT;
  for (let step = 0; step < YTM_BISECT_ITER; step++) {
    const mid = (lo + hi) / 2;
    if (priceBondByYield(coupons, faceValue, buyDate, mid, maturityDate) > buyDirtyPricePerBond) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
