/**
 * @fileoverview Bond (облигация) calculation — pure function, no DOM.
 * v1 model: fixed coupon, manual NKD, single progressive tax base.
 * Spec: docs/prompts/bond-calculator-architect-gemini.md (ТЗ от 02.12.2026).
 */

import { applyProgressiveTax } from "./tax";

const PERCENT_DIVISOR = 100;
const MONTHS_IN_YEAR = 12;

/** Coupon payments per year supported by the v1 UI. */
export type CouponFrequency = 1 | 2 | 4 | 12;

export const VALID_COUPON_FREQUENCIES: readonly CouponFrequency[] = [1, 2, 4, 12];

export interface BondParams {
  /** Number of bonds, integer ≥ 1. */
  quantity: number;
  /** Face value of one bond, ₽ (> 0). */
  faceValue: number;
  /** Purchase price, % of face (> 0). */
  buyPricePercent: number;
  /** Sale / redemption price, % of face (≥ 0). */
  sellPricePercent: number;
  /** Annual coupon rate, % (≥ 0; 0 = discount bond). */
  couponRate: number;
  /** Coupon payments per year. */
  couponsPerYear: CouponFrequency;
  /** Holding period, whole months (≥ 1). */
  holdingMonths: number;
  /** Accrued coupon income paid at purchase, ₽ per bond (≥ 0). */
  buyNkd: number;
  /** Accrued coupon income received at sale, ₽ per bond (≥ 0). */
  sellNkd: number;
  /** Broker commission per trade, % of the dirty amount (0 ≤ c < 100). */
  brokerCommissionPercent: number;
  /** Skip NDFL (e.g. tax-exempt account). */
  noTax: boolean;
  /** Collect per-event detail for the modal. */
  showDetails: boolean;
}

/** One row of the "Показать вычисление" modal. */
export interface BondEvent {
  index: number;
  /** `tax` is a synthetic row: the modal must reconcile with the after-tax total. */
  type: "coupon" | "sell" | "tax";
  label: string;
  /** Event month from the start of holding (rounded up for coupons). */
  month: number;
  /** Cash flow of the event, ₽ (tax row is negative). */
  amount: number;
  /** Running cash flow including the initial investment (negative at start). */
  cumulativeCashflow: number;
}

export interface BondResult {
  /** Dirty purchase amount + purchase commission, ₽. */
  totalInvested: number;
  /** Coupons received before tax, ₽. */
  totalCoupons: number;
  /** Number of coupon payments received. */
  couponCount: number;
  /** One coupon payment for the whole position, ₽. */
  singleCouponTotal: number;
  /** Price difference (clean prices), ₽. */
  priceDiff: number;
  /** NKD balance: (sellNkd - buyNkd) × quantity, ₽. */
  nkdDiff: number;
  buyCommission: number;
  sellCommission: number;
  totalCommission: number;
  profitBeforeTax: number;
  taxableBase: number;
  taxAmount: number;
  netProfit: number;
  /** Money on hand at the end: totalInvested + netProfit, ₽. */
  finalAmount: number;
  periodYieldPercent: number;
  annualYieldPercent: number;
  /** Empty unless showDetails is true. */
  events: BondEvent[];
}

/** Avoids NaN/Infinity leaking into the UI from a malformed call. */
function positiveOrZero(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function calculateBond(params: BondParams): BondResult {
  const quantity = positiveOrZero(params.quantity);
  const faceValue = positiveOrZero(params.faceValue);
  const buyPricePercent = positiveOrZero(params.buyPricePercent);
  const sellPricePercent = positiveOrZero(params.sellPricePercent);
  const couponRate = positiveOrZero(params.couponRate);
  const holdingMonths = positiveOrZero(params.holdingMonths);
  const buyNkd = positiveOrZero(params.buyNkd);
  const sellNkd = positiveOrZero(params.sellNkd);
  const commissionPercent = positiveOrZero(params.brokerCommissionPercent);

  // Guard: a zero/negative frequency must not divide by zero (validation rejects it upstream).
  const couponsPerYear = positiveOrZero(params.couponsPerYear);

  const buyCleanPrice = (faceValue * buyPricePercent) / PERCENT_DIVISOR;
  const sellCleanPrice = (faceValue * sellPricePercent) / PERCENT_DIVISOR;

  const buyAmount = quantity * (buyCleanPrice + buyNkd);
  const sellAmount = quantity * (sellCleanPrice + sellNkd);

  const buyCommission = (buyAmount * commissionPercent) / PERCENT_DIVISOR;
  const sellCommission = (sellAmount * commissionPercent) / PERCENT_DIVISOR;
  const totalCommission = buyCommission + sellCommission;
  const totalInvested = buyAmount + buyCommission;

  // shortcut: TD-14 — coupon count from months × frequency, no payment calendar
  const singleCouponPerBond =
    couponsPerYear > 0
      ? (faceValue * (couponRate / PERCENT_DIVISOR)) / couponsPerYear
      : 0;
  // Zero-coupon (discount) bonds have no payments, so no zero-amount rows in the modal.
  const couponCount =
    singleCouponPerBond > 0 && holdingMonths > 0
      ? Math.floor((holdingMonths * couponsPerYear) / MONTHS_IN_YEAR)
      : 0;

  const singleCouponTotal = quantity * singleCouponPerBond;
  const totalCoupons = singleCouponTotal * couponCount;

  const priceDiff = quantity * (sellCleanPrice - buyCleanPrice);
  const nkdDiff = quantity * (sellNkd - buyNkd);

  const profitBeforeTax = totalCoupons + priceDiff + nkdDiff - totalCommission;
  const taxableBase = Math.max(0, profitBeforeTax);

  // shortcut: TD-15 — one combined tax base for the whole holding period
  const taxAmount = params.noTax ? 0 : applyProgressiveTax(taxableBase);
  const netProfit = profitBeforeTax - taxAmount;
  const finalAmount = totalInvested + netProfit;

  // shortcut: TD-16 — simple annualized yield, no reinvestment / XIRR
  const periodYieldPercent =
    totalInvested > 0 ? (netProfit / totalInvested) * PERCENT_DIVISOR : 0;
  const annualYieldPercent =
    holdingMonths > 0 ? (periodYieldPercent * MONTHS_IN_YEAR) / holdingMonths : 0;

  const events: BondEvent[] = [];
  if (params.showDetails) {
    let running = -totalInvested;

    for (let i = 1; i <= couponCount; i += 1) {
      running += singleCouponTotal;
      events.push({
        index: i,
        type: "coupon",
        label: `Купон #${i}`,
        month: Math.ceil((i * MONTHS_IN_YEAR) / couponsPerYear),
        amount: singleCouponTotal,
        cumulativeCashflow: running,
      });
    }

    const sellNet = sellAmount - sellCommission;
    running += sellNet;
    events.push({
      index: events.length + 1,
      type: "sell",
      label: "Продажа / погашение",
      month: holdingMonths,
      amount: sellNet,
      cumulativeCashflow: running,
    });

    if (taxAmount > 0) {
      running -= taxAmount;
      events.push({
        index: events.length + 1,
        type: "tax",
        label: "НДФЛ",
        month: holdingMonths,
        amount: -taxAmount,
        cumulativeCashflow: running,
      });
    }
  }

  return {
    totalInvested,
    totalCoupons,
    couponCount,
    singleCouponTotal,
    priceDiff,
    nkdDiff,
    buyCommission,
    sellCommission,
    totalCommission,
    profitBeforeTax,
    taxableBase,
    taxAmount,
    netProfit,
    finalAmount,
    periodYieldPercent,
    annualYieldPercent,
    events,
  };
}
