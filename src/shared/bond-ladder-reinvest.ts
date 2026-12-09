/**
 * @fileoverview Coupon reinvestment for the bond ladder (stage 2):
 * "buffer" and "nearest_rung" scenarios plus the portfolio XIRR.
 * Pure: no DOM/fetch/Date.now().
 */

import { calculateXirr } from "./bond-xirr";
import { BUFFER_NET_FACTOR } from "./bond-reinvest";
import {
  PERCENT_DIVISOR, DAYS_PER_YEAR, positive, daysBetween,
  buildBaseCashflows, collectCouponEvents, ladderHorizon, marginalTax, effectPp,
} from "./bond-ladder-reinvest-core";
import { simulateNearestRung } from "./bond-ladder-reinvest-nearest";
import type { LadderCalcParams, LadderResult } from "./bond-ladder";

export type { CouponEvent } from "./bond-ladder-reinvest-core";
export {
  buildBaseCashflows, ladderHorizon, estimateAccruedInt,
} from "./bond-ladder-reinvest-core";

export type LadderReinvestMode = "none" | "buffer" | "nearest_rung";

export interface LadderReinvestConfig {
  mode: LadderReinvestMode;
  /** Annual rate for "buffer", %. */
  reinvestRatePercent: number;
  /** Parallel market-yield shift for "nearest_rung", p.p. */
  yieldShiftPp: number;
}

export interface LadderReinvestPurchase {
  secid: string;
  shortName: string;
  extraLots: number;
  extraQuantity: number;
  spentRub: number;
}

export interface LadderReinvestResult {
  mode: Exclude<LadderReinvestMode, "none">;
  horizonDate: string;
  appliedRatePercent: number | null;
  extraCouponsGross: number;
  bufferInterestGross: number;
  extraCommissions: number;
  extraTaxAmount: number;
  endingCashBuffer: number;
  purchasesByRung: LadderReinvestPurchase[];
  totalExtraLots: number;
  finalAmount: number;
  netProfit: number;
  effectRub: number;
  xirrPercent: number | null;
  effectXirrPp: number | null;
}

function bufferResult(
  params: LadderCalcParams, base: LadderResult, horizonDate: string, config: LadderReinvestConfig,
): LadderReinvestResult {
  const grossRate = positive(config.reinvestRatePercent) / PERCENT_DIVISOR;
  const yearBase = new Map<number, number>();
  let interestGross = 0, interestTax = 0, principal = 0;
  for (const event of collectCouponEvents(base.rungs)) {
    const rung = base.rungs[event.rungIndex];
    if (rung === undefined) continue;
    const gross = rung.quantity * event.valueRub;
    const tax = marginalTax(yearBase, Number(event.date.slice(0, 4)), gross, params.noTax);
    const net = gross - tax;
    const yearsLeft = Math.max(0, daysBetween(event.date, horizonDate)) / DAYS_PER_YEAR;
    const grown = net * Math.pow(1 + grossRate, yearsLeft);
    interestGross += grown - net;
    if (!params.noTax) {
      interestTax += grown - net * Math.pow(1 + grossRate * BUFFER_NET_FACTOR, yearsLeft);
    }
    principal += net;
  }
  const netGain = interestGross - interestTax;
  const baseFinal = base.totalInvested + base.netProfit;
  const finalAmount = baseFinal + netGain;
  const xirrPercent = calculateXirr([
    ...buildBaseCashflows(base.rungs, base.yearTaxes, horizonDate),
    { date: horizonDate, amount: netGain },
  ]);
  return {
    mode: "buffer",
    horizonDate,
    appliedRatePercent: positive(config.reinvestRatePercent),
    extraCouponsGross: 0, bufferInterestGross: interestGross, extraCommissions: 0,
    extraTaxAmount: interestTax, endingCashBuffer: principal + netGain, purchasesByRung: [],
    totalExtraLots: 0, finalAmount, netProfit: finalAmount - base.totalInvested,
    effectRub: netGain, xirrPercent, effectXirrPp: effectPp(xirrPercent, base.xirrPercent),
  };
}

/** Null for mode "none" or an empty ladder; otherwise the reinvestment result. */
export function simulateLadderReinvest(
  params: LadderCalcParams, base: LadderResult,
): LadderReinvestResult | null {
  const config = params.reinvest;
  if (!config || config.mode === "none") return null;
  const horizonDate = ladderHorizon(base.rungs);
  if (horizonDate === null) return null;
  return config.mode === "buffer"
    ? bufferResult(params, base, horizonDate, config)
    : simulateNearestRung(params, base, horizonDate, config);
}
