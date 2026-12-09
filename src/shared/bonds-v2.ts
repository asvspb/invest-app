/**
 * @fileoverview Bond calculator v2 — dates, coupon schedule, per-calendar-year NDFL.
 * Pure function: no DOM, no fetch, no Date.now() (dates come as parameters).
 * Spec: docs/prompts/bond-calculator-v2-moex-tax-years-gemini.md.
 */

import { applyProgressiveTax } from "./tax";
import { parseIsoDate } from "./bond-dates";
import { calculateXirr, type CashflowPoint } from "./bond-xirr";
import { simulateBondReinvest, type BondReinvestConfig, type BondReinvestResult } from "./bond-reinvest";
import type { BondCouponItem } from "./types";

const PERCENT_DIVISOR = 100;
const DAY_MS = 86_400_000;
const DAYS_PER_YEAR = 365;

export interface BondParamsV2 {
  quantity: number;
  faceValue: number;
  buyPricePercent: number;
  sellPricePercent: number;
  /** YYYY-MM-DD. */
  buyDate: string;
  /** YYYY-MM-DD, strictly after buyDate. */
  sellDate: string;
  coupons: BondCouponItem[];
  buyNkd: number;
  sellNkd: number;
  brokerCommissionPercent: number;
  noTax: boolean;
  showDetails: boolean;
  /** Optional coupon-reinvestment scenario; absent/"none" keeps legacy behaviour. */
  reinvest?: BondReinvestConfig;
}

export interface BondYearTax {
  year: number;
  couponIncome: number;
  priceResult: number;
  nkdResult: number;
  commissions: number;
  taxableBase: number;
  taxAmount: number;
}

export interface BondEventV2 {
  index: number;
  type: "coupon" | "sell" | "tax" | "reinvest";
  label: string;
  /** YYYY-MM-DD. */
  date: string;
  amount: number;
  cumulativeCashflow: number;
}

export interface BondResultV2 {
  holdingDays: number;
  totalInvested: number;
  totalCoupons: number;
  couponCount: number;
  priceDiff: number;
  nkdDiff: number;
  buyCommission: number;
  sellCommission: number;
  totalCommission: number;
  profitBeforeTax: number;
  taxAmount: number;
  netProfit: number;
  finalAmount: number;
  periodYieldPercent: number;
  annualYieldPercent: number;
  /** Annualised money-weighted return on base cashflows; null when undefined. */
  xirrPercent: number | null;
  yearTaxes: BondYearTax[];
  scheduleComplete: boolean;
  events: BondEventV2[];
  /** Filled only when params.reinvest.mode is "buffer" or "same_bond". */
  reinvest?: BondReinvestResult;
}

function positiveOrZero(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function calculateBondV2(params: BondParamsV2): BondResultV2 {
  const quantity = positiveOrZero(params.quantity);
  const faceValue = positiveOrZero(params.faceValue);
  const buyPricePercent = positiveOrZero(params.buyPricePercent);
  const sellPricePercent = positiveOrZero(params.sellPricePercent);
  const buyNkd = positiveOrZero(params.buyNkd);
  const sellNkd = positiveOrZero(params.sellNkd);
  const commissionPercent = positiveOrZero(params.brokerCommissionPercent);

  const buyCleanPrice = (faceValue * buyPricePercent) / PERCENT_DIVISOR;
  const sellCleanPrice = (faceValue * sellPricePercent) / PERCENT_DIVISOR;
  const buyAmount = quantity * (buyCleanPrice + buyNkd);
  const sellAmount = quantity * (sellCleanPrice + sellNkd);
  const buyCommission = (buyAmount * commissionPercent) / PERCENT_DIVISOR;
  const sellCommission = (sellAmount * commissionPercent) / PERCENT_DIVISOR;
  const totalCommission = buyCommission + sellCommission;
  const totalInvested = buyAmount + buyCommission;

  const buyMs = parseIsoDate(params.buyDate);
  const sellMs = parseIsoDate(params.sellDate);
  const datesValid = buyMs !== null && sellMs !== null && sellMs > buyMs;
  const holdingDays = buyMs !== null && sellMs !== null && sellMs > buyMs
    ? (sellMs - buyMs) / DAY_MS
    : 0;

  const validCoupons = params.coupons.filter((coupon) => parseIsoDate(coupon.date) !== null);
  const activeCoupons = datesValid
    ? validCoupons
        .filter((coupon) => coupon.valueRub > 0 && coupon.date > params.buyDate
          && coupon.date <= params.sellDate)
        .sort((a, b) => a.date.localeCompare(b.date))
    : [];

  const totalCoupons = activeCoupons.reduce(
    (sum, coupon) => sum + quantity * coupon.valueRub,
    0,
  );
  const priceDiff = quantity * (sellCleanPrice - buyCleanPrice);
  const nkdDiff = quantity * (sellNkd - buyNkd);
  const profitBeforeTax = totalCoupons + priceDiff + nkdDiff - totalCommission;

  // shortcut: TD-18 — coupon by payment date, record date not modeled
  const couponByYear = new Map<number, number>();
  for (const coupon of activeCoupons) {
    const year = Number(coupon.date.slice(0, 4));
    couponByYear.set(year, (couponByYear.get(year) ?? 0) + quantity * coupon.valueRub);
  }

  const sellYear = datesValid ? Number(params.sellDate.slice(0, 4)) : null;
  const years = new Set<number>(couponByYear.keys());
  if (sellYear !== null) years.add(sellYear);

  // shortcut: TD-17 — one combined tax base per calendar year, no loss carryforward
  const yearTaxes: BondYearTax[] = [...years].sort((a, b) => a - b).map((year) => {
    const isSaleYear = year === sellYear;
    const couponIncome = couponByYear.get(year) ?? 0;
    const priceResult = isSaleYear ? priceDiff : 0;
    const nkdResult = isSaleYear ? nkdDiff : 0;
    const commissions = isSaleYear ? totalCommission : 0;
    const taxableBase = Math.max(0, couponIncome + priceResult + nkdResult - commissions);
    const taxAmount = params.noTax || taxableBase <= 0
      ? 0
      : applyProgressiveTax(taxableBase);
    return {
      year,
      couponIncome,
      priceResult,
      nkdResult,
      commissions,
      taxableBase,
      taxAmount,
    };
  });

  const taxAmount = yearTaxes.reduce((sum, row) => sum + row.taxAmount, 0);
  const netProfit = profitBeforeTax - taxAmount;
  const finalAmount = totalInvested + netProfit;
  const periodYieldPercent =
    totalInvested > 0 ? (netProfit / totalInvested) * PERCENT_DIVISOR : 0;
  const annualYieldPercent =
    holdingDays > 0 ? (periodYieldPercent * DAYS_PER_YEAR) / holdingDays : 0;

  const cashflows: CashflowPoint[] = datesValid
    ? [
        { date: params.buyDate, amount: -totalInvested },
        ...activeCoupons.map((coupon) => ({
          date: coupon.date,
          amount: quantity * coupon.valueRub,
        })),
        { date: params.sellDate, amount: sellAmount - sellCommission },
        ...yearTaxes
          .filter((row) => row.taxAmount > 0)
          .map((row) => ({
            date: row.year === sellYear ? params.sellDate : `${row.year}-12-31`,
            amount: -row.taxAmount,
          })),
      ]
    : [];
  const xirrPercent = datesValid ? calculateXirr(cashflows) : null;

  const lastCouponDate = validCoupons.length > 0
    ? validCoupons[validCoupons.length - 1]?.date ?? null
    : null;
  const scheduleComplete = params.coupons.length === 0
    ? true
    : lastCouponDate !== null && lastCouponDate >= params.sellDate;

  const events: BondEventV2[] = [];
  if (params.showDetails && datesValid) {
    interface Draft {
      date: string;
      order: number;
      type: BondEventV2["type"];
      label: string;
      amount: number;
    }
    const drafts: Draft[] = activeCoupons.map((coupon) => ({
      date: coupon.date,
      order: 1,
      type: "coupon",
      label: "Купон",
      amount: quantity * coupon.valueRub,
    }));

    drafts.push({
      date: params.sellDate,
      order: 2,
      type: "sell",
      label: "Продажа / погашение",
      amount: sellAmount - sellCommission,
    });

    for (const row of yearTaxes) {
      if (row.taxAmount <= 0) continue;
      drafts.push({
        date: row.year === sellYear ? params.sellDate : `${row.year}-12-31`,
        order: 3,
        type: "tax",
        label: `НДФЛ за ${row.year}`,
        amount: -row.taxAmount,
      });
    }

    drafts.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);
    let running = -totalInvested;
    for (const draft of drafts) {
      running += draft.amount;
      events.push({
        index: events.length + 1,
        type: draft.type,
        label: draft.label,
        date: draft.date,
        amount: draft.amount,
        cumulativeCashflow: running,
      });
    }
  }

  const result: BondResultV2 = {
    holdingDays,
    totalInvested,
    totalCoupons,
    couponCount: activeCoupons.length,
    priceDiff,
    nkdDiff,
    buyCommission,
    sellCommission,
    totalCommission,
    profitBeforeTax,
    taxAmount,
    netProfit,
    finalAmount,
    periodYieldPercent,
    annualYieldPercent,
    xirrPercent,
    yearTaxes,
    scheduleComplete,
    events,
  };
  const reinvest = simulateBondReinvest(params, result);
  return reinvest === null ? result : { ...result, reinvest };
}
