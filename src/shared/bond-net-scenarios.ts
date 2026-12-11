/**
 * @fileoverview Pure net-yield scenarios for Screener RUB bonds ("buy today -> hold to maturity").
 * Reuses TAX_RATE_13 from tax.ts; flat key-rate reinvestment is an intentional ranking shortcut.
 */

import { TAX_RATE_13 } from "./tax";

export type ScreenerTaxMode = "standard" | "ldv" | "iis3";

export interface CouponEvent {
  date: string;
  amount: number;
}

export interface NetScenarioInput {
  pricePercent: number;
  faceValue: number;
  couponRub: number;
  couponsPerYear: number;
  nextCouponDate: string | null | undefined;
  maturityDate: string | null | undefined;
  buyDate: string;
  nkdRub?: number | null;
  keyRatePercent: number;
  taxMode: ScreenerTaxMode;
}

export interface NetScenarioResult {
  periodYieldPercent: number;
  simpleAnnualPercent: number;
  effectiveAnnualPercent: number | null;
}

const MS_PER_DAY = 86_400_000;
const DAYS_IN_YEAR = 365;
const LDV_MIN_YEARS = 3;

function addMonthsIso(iso: string, months: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

function daysBetween(fromIso: string, toIso: string): number {
  return (Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / MS_PER_DAY;
}

/** Build coupon schedule anchored on nextCouponDate up to matDate. */
export function buildCouponSeries(
  _face: number,
  couponRub: number,
  perYear: number,
  nextCouponDate: string | null | undefined,
  matDate: string | null | undefined,
): CouponEvent[] {
  if (!nextCouponDate || !matDate || couponRub <= 0 || perYear <= 0) return [];
  const stepMonths = Math.max(1, Math.round(12 / perYear));
  const out: CouponEvent[] = [];
  let cur = nextCouponDate;
  for (let i = 0; i < 200 && cur <= matDate; i += 1) {
    out.push({ date: cur, amount: couponRub });
    cur = addMonthsIso(cur, stepMonths);
  }
  return out;
}

/**
 * Net yield scenario to maturity with flat key-rate coupon reinvestment.
 * // shortcut: flat keyRatePercent for reinvestment, no tax on reinvestment interest,
 * // and flat TAX_RATE_13 instead of progressive brackets → docs/tech-debt.md
 */
export function netScenario(input: NetScenarioInput): NetScenarioResult | null {
  if (!input.maturityDate || !input.nextCouponDate) return null;
  if (input.pricePercent <= 0 || input.faceValue <= 0 || input.couponRub <= 0) return null;
  const totalDays = daysBetween(input.buyDate, input.maturityDate);
  if (!Number.isFinite(totalDays) || totalDays <= 0) return null;

  const nkd = Math.max(0, input.nkdRub ?? 0);
  const priceRub = (input.pricePercent / 100) * input.faceValue;
  const invested = priceRub + nkd;
  if (invested <= 0) return null;

  const coupons = buildCouponSeries(
    input.faceValue,
    input.couponRub,
    input.couponsPerYear > 0 ? input.couponsPerYear : 2,
    input.nextCouponDate,
    input.maturityDate,
  );
  if (coupons.length === 0) return null;

  const couponTaxRate = input.taxMode === "iis3" ? 0 : TAX_RATE_13;
  const rho = Math.max(0, input.keyRatePercent) / 100;
  let couponsTv = 0;
  for (const c of coupons) {
    if (c.date <= input.buyDate) continue;
    const netCoupon = c.amount * (1 - couponTaxRate);
    const remYears = Math.max(0, daysBetween(c.date, input.maturityDate)) / DAYS_IN_YEAR;
    couponsTv += netCoupon * Math.pow(1 + rho, remYears);
  }

  const yearsToMat = totalDays / DAYS_IN_YEAR;
  const ldvExempt = input.taxMode === "ldv" && yearsToMat >= LDV_MIN_YEARS;
  const priceGain = Math.max(0, input.faceValue - invested);
  const capTax = input.taxMode === "iis3" || ldvExempt ? 0 : priceGain * TAX_RATE_13;
  const tv = input.faceValue - capTax + couponsTv;

  const periodRatio = tv / invested;
  const periodYieldPercent = (periodRatio - 1) * 100;
  const simpleAnnualPercent = periodYieldPercent * (DAYS_IN_YEAR / totalDays);
  const effectiveAnnualPercent =
    periodRatio > 0 ? (Math.pow(periodRatio, DAYS_IN_YEAR / totalDays) - 1) * 100 : null;

  return { periodYieldPercent, simpleAnnualPercent, effectiveAnnualPercent };
}
