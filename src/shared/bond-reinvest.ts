/**
 * @fileoverview Coupon reinvestment for one bond (stage 1, TD-16): "buffer" and
 * "same_bond" modes. Pure: no DOM/fetch/Date.now().
 */

import { applyProgressiveTax } from "./tax";
import { parseIsoDate } from "./bond-dates";
import { priceBondByYield, solveImpliedYtm } from "./bond-xirr";
import type { BondCouponItem } from "./types";
import type { BondParamsV2, BondResultV2, BondEventV2 } from "./bonds-v2";

const PERCENT_DIVISOR = 100, DAY_MS = 86_400_000, DAYS_PER_YEAR = 365;
const MIN_REINVEST_PRICE_RUB = 1;
// shortcut: TD-34 — buffer income tax on a brokerage account is approximated by an
// effective 13% factor (r * 0.87) instead of per-year progressive brackets → docs/tech-debt.md
export const BUFFER_NET_FACTOR = 0.87;

export type BondReinvestMode = "none" | "buffer" | "same_bond";

export interface BondReinvestConfig {
  mode: BondReinvestMode;
  reinvestRatePercent: number;
  yieldShiftPp: number;
}

export interface BondReinvestResult {
  mode: Exclude<BondReinvestMode, "none">;
  baseYtmPercent: number | null;
  appliedRatePercent: number;
  extraQuantity: number;
  extraCouponsGross: number;
  bufferInterestGross: number;
  extraCommissions: number;
  extraTaxAmount: number;
  endingCashBuffer: number;
  finalAmount: number;
  netProfit: number;
  effectRub: number;
  effectiveAnnualYieldPercent: number;
  effectYieldPp: number;
  events: BondEventV2[];
}

function positive(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function marginalTax(prevBase: number, delta: number, noTax: boolean): number {
  return noTax ? 0 : applyProgressiveTax(prevBase + delta) - applyProgressiveTax(prevBase);
}

function cagrPercent(totalInvested: number, finalAmount: number, holdingDays: number): number {
  if (totalInvested > 0 && holdingDays > 0 && finalAmount > 0) {
    return (Math.pow(finalAmount / totalInvested, DAYS_PER_YEAR / holdingDays) - 1) * PERCENT_DIVISOR;
  }
  return 0;
}

function activeCoupons(params: BondParamsV2): BondCouponItem[] {
  return params.coupons
    .filter((item) => parseIsoDate(item.date) !== null)
    .filter((item) => item.valueRub > 0 && item.date > params.buyDate && item.date <= params.sellDate)
    .sort((a, b) => a.date.localeCompare(b.date));
}

function simulateBuffer(
  params: BondParamsV2, base: BondResultV2, config: BondReinvestConfig,
): BondReinvestResult {
  const quantity = positive(params.quantity);
  const sellMs = parseIsoDate(params.sellDate);
  const grossRate = Math.max(0, config.reinvestRatePercent) / PERCENT_DIVISOR;
  const yearBase = new Map<number, number>();
  let bufferPrincipal = 0, bufferInterestGross = 0, bufferInterestTax = 0;
  for (const item of activeCoupons(params)) {
    const couponMs = parseIsoDate(item.date);
    if (sellMs === null || couponMs === null) continue;
    const gross = quantity * item.valueRub;
    const year = Number(item.date.slice(0, 4));
    const couponTax = marginalTax(yearBase.get(year) ?? 0, gross, params.noTax);
    yearBase.set(year, (yearBase.get(year) ?? 0) + gross);
    const net = gross - couponTax;
    const yearsLeft = Math.max(0, (sellMs - couponMs) / DAY_MS) / DAYS_PER_YEAR;
    const grownGross = net * Math.pow(1 + grossRate, yearsLeft);
    bufferInterestGross += grownGross - net;
    if (!params.noTax) {
      bufferInterestTax += grownGross - net * Math.pow(1 + grossRate * BUFFER_NET_FACTOR, yearsLeft);
    }
    bufferPrincipal += net;
  }
  const netBufferGain = bufferInterestGross - bufferInterestTax;
  const finalAmount = base.finalAmount + netBufferGain;
  const effective = cagrPercent(base.totalInvested, finalAmount, base.holdingDays);
  const baseCagr = cagrPercent(base.totalInvested, base.finalAmount, base.holdingDays);
  return {
    mode: "buffer",
    baseYtmPercent: null,
    appliedRatePercent: Math.max(0, config.reinvestRatePercent),
    extraQuantity: 0, extraCouponsGross: 0, bufferInterestGross,
    extraCommissions: 0, extraTaxAmount: bufferInterestTax,
    endingCashBuffer: bufferPrincipal + netBufferGain, finalAmount,
    netProfit: finalAmount - base.totalInvested, effectRub: netBufferGain,
    effectiveAnnualYieldPercent: effective, effectYieldPp: effective - baseCagr,
    events: [],
  };
}

interface PurchaseState {
  extraQty: number; cashBuffer: number; extraCouponsGross: number; sumTaxC: number;
  extraBuyCostClean: number; extraBuyCommission: number; reinvestSpent: number;
  yearBase: Map<number, number>; events: BondEventV2[];
}

function runPurchases(
  params: BondParamsV2, valid: BondCouponItem[], active: BondCouponItem[], quantity: number,
  faceValue: number, scenarioYtm: number, maturityDate: string, commission: number,
): PurchaseState {
  // Purchases happen on coupon payment dates, so accrued interest is exactly 0.
  const state: PurchaseState = {
    extraQty: 0, cashBuffer: 0, extraCouponsGross: 0, sumTaxC: 0,
    extraBuyCostClean: 0, extraBuyCommission: 0, reinvestSpent: 0,
    yearBase: new Map<number, number>(), events: [],
  };
  for (const item of active) {
    const year = Number(item.date.slice(0, 4));
    const prevBase = state.yearBase.get(year) ?? 0;
    const gross = (quantity + state.extraQty) * item.valueRub;
    const tax = marginalTax(prevBase, gross, params.noTax);
    state.yearBase.set(year, prevBase + gross);
    state.extraCouponsGross += state.extraQty * item.valueRub;
    state.sumTaxC += tax;
    state.cashBuffer += gross - tax;
    if (item.date >= params.sellDate) continue;
    const fairPrice = Math.max(
      MIN_REINVEST_PRICE_RUB,
      priceBondByYield(valid, faceValue, item.date, scenarioYtm, maturityDate),
    );
    const unitCost = fairPrice * (1 + commission / PERCENT_DIVISOR);
    const bought = unitCost > 0 ? Math.floor(state.cashBuffer / unitCost) : 0;
    if (bought <= 0) continue;
    const buyGross = bought * fairPrice;
    const buyFee = (buyGross * commission) / PERCENT_DIVISOR;
    state.cashBuffer -= buyGross + buyFee;
    state.extraQty += bought;
    state.extraBuyCostClean += buyGross;
    state.extraBuyCommission += buyFee;
    state.reinvestSpent += buyGross + buyFee;
    if (params.showDetails) {
      const percentOfFace = faceValue > 0 ? (fairPrice / faceValue) * PERCENT_DIVISOR : 0;
      state.events.push({
        index: state.events.length + 1, type: "reinvest", date: item.date,
        label: `Докупка ${bought} шт. по ${percentOfFace.toFixed(2)}%`,
        amount: -(buyGross + buyFee), cumulativeCashflow: -state.reinvestSpent,
      });
    }
  }
  return state;
}

function yearTaxTotal(
  params: BondParamsV2, base: BondResultV2, state: PurchaseState,
  sellClean: number, sellNkd: number, extraSellCommission: number,
): number {
  const sellYear = Number(params.sellDate.slice(0, 4));
  const years = new Set<number>(state.yearBase.keys());
  years.add(sellYear);
  let total = 0;
  for (const year of years) {
    const isSaleYear = year === sellYear;
    const couponIncome = state.yearBase.get(year) ?? 0;
    const priceDiff = isSaleYear ? base.priceDiff + state.extraQty * sellClean - state.extraBuyCostClean : 0;
    const nkdDiff = isSaleYear ? base.nkdDiff + state.extraQty * sellNkd : 0;
    const commissions = isSaleYear ? base.totalCommission + state.extraBuyCommission + extraSellCommission : 0;
    const taxableBase = Math.max(0, couponIncome + priceDiff + nkdDiff - commissions);
    total += params.noTax || taxableBase <= 0 ? 0 : applyProgressiveTax(taxableBase);
  }
  return total;
}

function simulateSameBond(
  params: BondParamsV2, base: BondResultV2, config: BondReinvestConfig,
): BondReinvestResult {
  const quantity = positive(params.quantity);
  const faceValue = positive(params.faceValue);
  const buyClean = (faceValue * positive(params.buyPricePercent)) / PERCENT_DIVISOR;
  const sellClean = (faceValue * positive(params.sellPricePercent)) / PERCENT_DIVISOR;
  const buyNkd = positive(params.buyNkd), sellNkd = positive(params.sellNkd);
  const commission = positive(params.brokerCommissionPercent);
  const valid = params.coupons.filter((item) => parseIsoDate(item.date) !== null);
  const lastCouponDate = valid.reduce((max, item) => (item.date > max ? item.date : max), "");
  const maturityDate = lastCouponDate > params.sellDate ? lastCouponDate : params.sellDate;
  const solvedYtm = solveImpliedYtm(valid, faceValue, params.buyDate, buyClean + buyNkd, maturityDate);
  const scenarioYtm = Math.max(0, (solvedYtm ?? 0) + config.yieldShiftPp);
  const state = runPurchases(
    params, valid, activeCoupons(params), quantity, faceValue, scenarioYtm, maturityDate, commission,
  );
  const baseSellNet = quantity * (sellClean + sellNkd) - base.sellCommission;
  const extraSellGross = state.extraQty * (sellClean + sellNkd);
  const extraSellCommission = (extraSellGross * commission) / PERCENT_DIVISOR;
  const totalTax = yearTaxTotal(params, base, state, sellClean, sellNkd, extraSellCommission);
  const finalAmount = state.cashBuffer + baseSellNet + (extraSellGross - extraSellCommission)
    - (totalTax - state.sumTaxC);
  const effective = cagrPercent(base.totalInvested, finalAmount, base.holdingDays);
  const baseCagr = cagrPercent(base.totalInvested, base.finalAmount, base.holdingDays);
  return {
    mode: "same_bond",
    baseYtmPercent: solvedYtm, appliedRatePercent: scenarioYtm,
    extraQuantity: state.extraQty, extraCouponsGross: state.extraCouponsGross,
    bufferInterestGross: 0, extraCommissions: state.extraBuyCommission + extraSellCommission,
    extraTaxAmount: totalTax - base.taxAmount, endingCashBuffer: state.cashBuffer, finalAmount,
    netProfit: finalAmount - base.totalInvested, effectRub: finalAmount - base.finalAmount,
    effectiveAnnualYieldPercent: effective, effectYieldPp: effective - baseCagr,
    events: state.events,
  };
}

/** Returns null for mode "none"; otherwise the reinvestment result. */
export function simulateBondReinvest(
  params: BondParamsV2, base: BondResultV2,
): BondReinvestResult | null {
  const config = params.reinvest;
  if (!config || config.mode === "none") return null;
  return config.mode === "buffer"
    ? simulateBuffer(params, base, config)
    : simulateSameBond(params, base, config);
}
