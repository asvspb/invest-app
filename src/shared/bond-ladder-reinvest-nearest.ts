/**
 * @fileoverview Ladder mode "nearest_rung": coupons buy the closest open rung
 * (stage 2). Pure: no DOM/fetch/Date.now().
 */

import { applyProgressiveTax } from "./tax";
import { priceBondByYield, calculateXirr, solveImpliedYtm, type CashflowPoint } from "./bond-xirr";
import {
  PERCENT_DIVISOR, MIN_TARGET_RUNG_DAYS, MIN_REINVEST_PRICE_RUB,
  positive, daysBetween, buildBaseCashflows, collectCouponEvents, estimateAccruedInt,
  marginalTax, effectPp,
} from "./bond-ladder-reinvest-core";
import type { LadderCalcParams, LadderResult, LadderRung } from "./bond-ladder";
import type {
  LadderReinvestConfig, LadderReinvestPurchase, LadderReinvestResult,
} from "./bond-ladder-reinvest";

interface YearExtra { coupon: number; price: number; nkd: number; comm: number; }
interface RungState {
  rung: LadderRung; extraQty: number; extraLots: number; spentRub: number;
  buyClean: number; buyNkd: number; buyComm: number;
}

/**
 * Market YTM drives future purchases even for a manual rung (coupons buy at market,
 * not at the historical entry price). A manual draft may arrive without an ISS quote,
 * so fall back to the YTM implied by its own entry price.
 */
function rungYtm(rung: LadderRung): number {
  if (rung.ytmPercent > 0) return rung.ytmPercent;
  const matDate = rung.bond.matDate;
  if (matDate === null || rung.quantity <= 0) return 0;
  // cost includes commission, so the implied YTM is a hair conservative.
  const dirty = rung.cost / rung.quantity;
  return solveImpliedYtm(rung.bond.coupons, rung.bond.faceValue, rung.buyDate, dirty, matDate) ?? 0;
}

/** Nearest open rung: smallest maturity still at least MIN_TARGET_RUNG_DAYS ahead. */
function pickTarget(states: RungState[], dateIso: string): RungState | null {
  let best: RungState | null = null;
  let bestMat = "";
  for (const state of states) {
    const matDate = state.rung.bond.matDate;
    if (matDate === null || daysBetween(dateIso, matDate) < MIN_TARGET_RUNG_DAYS) continue;
    if (best === null || matDate < bestMat) {
      best = state;
      bestMat = matDate;
    }
  }
  return best;
}

function buyOnDate(
  states: RungState[], date: string, cashBuffer: number, commission: number,
  config: LadderReinvestConfig, flows: CashflowPoint[],
): number {
  const target = pickTarget(states, date);
  const matDate = target?.rung.bond.matDate ?? null;
  if (target === null || matDate === null) return cashBuffer;
  const ytm = Math.max(0, rungYtm(target.rung) + config.yieldShiftPp);
  const dirtyPrice = Math.max(MIN_REINVEST_PRICE_RUB, priceBondByYield(
    target.rung.bond.coupons, target.rung.bond.faceValue, date, ytm, matDate,
  ));
  const nkd = estimateAccruedInt(target.rung.bond.coupons, date);
  const cleanPrice = Math.max(0, dirtyPrice - nkd);
  const lotSize = Math.max(1, target.rung.bond.lotSize);
  const unitCost = lotSize * dirtyPrice * (1 + commission / PERCENT_DIVISOR);
  const lots = unitCost > 0 ? Math.floor(cashBuffer / unitCost) : 0;
  if (lots <= 0) return cashBuffer;
  const quantity = lots * lotSize;
  const spent = quantity * dirtyPrice * (1 + commission / PERCENT_DIVISOR);
  target.extraQty += quantity;
  target.extraLots += lots;
  target.spentRub += spent;
  target.buyClean += quantity * cleanPrice;
  target.buyNkd += quantity * nkd;
  target.buyComm += (quantity * dirtyPrice * commission) / PERCENT_DIVISOR;
  flows.push({ date, amount: -spent });
  return cashBuffer - spent;
}

export function simulateNearestRung(
  params: LadderCalcParams, base: LadderResult, horizonDate: string, config: LadderReinvestConfig,
): LadderReinvestResult {
  const commission = positive(params.brokerCommissionPercent);
  const states: RungState[] = base.rungs.map((rung) => ({
    rung, extraQty: 0, extraLots: 0, spentRub: 0, buyClean: 0, buyNkd: 0, buyComm: 0,
  }));
  const events = collectCouponEvents(base.rungs);
  const yearBase = new Map<number, number>();
  const extraByYear = new Map<number, YearExtra>();
  const extraCouponFlows: CashflowPoint[] = [];
  const purchaseFlows: CashflowPoint[] = [];
  let cashBuffer = 0, extraCouponsGross = 0, withheldTax = 0;

  function extraRow(year: number): YearExtra {
    const row = extraByYear.get(year) ?? { coupon: 0, price: 0, nkd: 0, comm: 0 };
    extraByYear.set(year, row);
    return row;
  }

  let cursor = 0;
  while (cursor < events.length) {
    const date = events[cursor]?.date ?? "";
    while (cursor < events.length && events[cursor]?.date === date) {
      const event = events[cursor];
      cursor += 1;
      if (event === undefined) continue;
      const state = states[event.rungIndex];
      if (state === undefined) continue;
      const gross = (state.rung.quantity + state.extraQty) * event.valueRub;
      const year = Number(date.slice(0, 4));
      const tax = marginalTax(yearBase, year, gross, params.noTax);
      const extraGross = state.extraQty * event.valueRub;
      if (extraGross > 0) {
        extraCouponsGross += extraGross;
        extraRow(year).coupon += extraGross;
        extraCouponFlows.push({ date, amount: extraGross });
      }
      withheldTax += tax;
      cashBuffer += gross - tax;
    }
    cashBuffer = buyOnDate(states, date, cashBuffer, commission, config, purchaseFlows);
  }

  for (const state of states) {
    const matDate = state.rung.bond.matDate;
    if (matDate === null || state.extraQty <= 0) continue;
    const row = extraRow(Number(matDate.slice(0, 4)));
    row.price += state.extraQty * state.rung.bond.faceValue - state.buyClean;
    row.nkd -= state.buyNkd;
    row.comm += state.buyComm;
  }
  let extraTaxAmount = 0;
  if (!params.noTax) {
    for (const [year, row] of extraByYear) {
      const baseRow = base.yearTaxes.find((item) => item.year === year);
      const baseRaw = baseRow === undefined
        ? 0
        : baseRow.couponIncome + baseRow.priceResult + baseRow.nkdResult - baseRow.commissions;
      const totalRaw = baseRaw + row.coupon + row.price + row.nkd - row.comm;
      extraTaxAmount += applyProgressiveTax(Math.max(0, totalRaw))
        - applyProgressiveTax(Math.max(0, baseRaw));
    }
  }

  const totalRedeem = states.reduce(
    (sum, state) => sum + (state.rung.quantity + state.extraQty) * state.rung.bond.faceValue, 0,
  );
  const finalAmount = cashBuffer + totalRedeem - (base.taxAmount + extraTaxAmount - withheldTax);

  const flows: CashflowPoint[] = [
    ...buildBaseCashflows(base.rungs, base.yearTaxes, horizonDate),
    ...purchaseFlows,
    ...extraCouponFlows,
  ];
  for (const state of states) {
    const matDate = state.rung.bond.matDate;
    if (matDate !== null && state.extraQty > 0) {
      flows.push({ date: matDate, amount: state.extraQty * state.rung.bond.faceValue });
    }
  }
  if (extraTaxAmount > 0) flows.push({ date: horizonDate, amount: -extraTaxAmount });
  const xirrPercent = calculateXirr(flows);

  const purchasesByRung: LadderReinvestPurchase[] = states
    .filter((state) => state.extraLots > 0)
    .map((state) => ({
      secid: state.rung.bond.secid,
      shortName: state.rung.bond.shortName,
      extraLots: state.extraLots,
      extraQuantity: state.extraQty,
      spentRub: state.spentRub,
    }));

  return {
    mode: "nearest_rung",
    horizonDate,
    appliedRatePercent: null,
    extraCouponsGross,
    bufferInterestGross: 0,
    extraCommissions: states.reduce((sum, state) => sum + state.buyComm, 0),
    extraTaxAmount,
    endingCashBuffer: cashBuffer,
    purchasesByRung,
    totalExtraLots: states.reduce((sum, state) => sum + state.extraLots, 0),
    finalAmount,
    netProfit: finalAmount - base.totalInvested,
    effectRub: finalAmount - (base.totalInvested + base.netProfit),
    xirrPercent,
    effectXirrPp: effectPp(xirrPercent, base.xirrPercent),
  };
}
