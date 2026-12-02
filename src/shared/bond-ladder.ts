/**
 * @fileoverview Bond ladder model: target dates, lot allocation, portfolio NDFL by year.
 * Pure function: no DOM, no fetch, no Date.now().
 */

import { applyProgressiveTax } from "./tax";
import type { BondIssDetails } from "./bond-moex";
import type { BondYearTax } from "./bonds-v2";

const PERCENT_DIVISOR = 100;

export interface LadderRungInput {
  index: number;
  targetDate: string;
  bond: BondIssDetails;
  ytmPercent: number;
  lotSize: number;
}

export interface LadderCalcParams {
  capital: number;
  rungCount: number;
  startDate: string;
  brokerCommissionPercent: number;
  noTax: boolean;
  rungs: LadderRungInput[];
  unfilled: Array<{ targetDate: string; reason: string }>;
}

export interface LadderRung {
  index: number;
  targetDate: string;
  bond: BondIssDetails;
  lots: number;
  quantity: number;
  cost: number;
  accruedInt: number;
  coupons: number;
  redemption: number;
  profitBeforeTax: number;
  ytmPercent: number;
  warnings: string[];
}

export interface LadderResult {
  rungs: LadderRung[];
  unfilled: Array<{ targetDate: string; reason: string }>;
  totalInvested: number;
  leftoverCash: number;
  totalCoupons: number;
  totalRedemption: number;
  profitBeforeTax: number;
  yearTaxes: BondYearTax[];
  taxAmount: number;
  netProfit: number;
  averageYieldPercent: number;
  warnings: string[];
}

function positiveOrZero(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function rungWarnings(bond: BondIssDetails, startDate: string, matDate: string): string[] {
  const warnings: string[] = [];
  if (bond.hasAmortization) warnings.push("Амортизация номинала не моделируется");
  if (bond.hasUnknownCoupons) warnings.push("Часть купонов с неизвестной суммой пропущена");
  if (bond.lastCouponDate !== null && bond.lastCouponDate < matDate) {
    warnings.push(`График купонов заканчивается ${bond.lastCouponDate}: выплаты после неё неизвестны`);
  }
  if (bond.offerDate !== null && bond.offerDate > startDate && bond.offerDate <= matDate) {
    warnings.push(`В периоде есть оферта ${bond.offerDate}`);
  }
  return warnings;
}

/** Calculate one ladder and aggregate NDFL once per calendar year across all rungs. */
export function calculateLadder(params: LadderCalcParams): LadderResult {
  const capital = positiveOrZero(params.capital);
  const commissionPercent = positiveOrZero(params.brokerCommissionPercent);
  const targetBudget =
    params.rungCount > 0 ? capital / params.rungCount : 0;

  const rungs: LadderRung[] = [];
  const unfilled = [...params.unfilled];
  const warnings: string[] = [];

  const byYear = new Map<number, {
    couponIncome: number;
    priceResult: number;
    nkdResult: number;
    commissions: number;
  }>();

  for (const item of params.rungs) {
    const { bond } = item;
    const matDate = bond.matDate;
    const pricePercent = bond.pricePercent;
    if (matDate === null || pricePercent === null || pricePercent <= 0 || bond.faceValue <= 0) {
      unfilled.push({ targetDate: item.targetDate, reason: "Нет цены или даты погашения" });
      continue;
    }

    const cleanPrice = (bond.faceValue * pricePercent) / PERCENT_DIVISOR;
    const lotSize = Math.max(1, item.lotSize);
    const lotCost =
      lotSize * (cleanPrice + bond.accruedInt) * (1 + commissionPercent / PERCENT_DIVISOR);
    const lots = lotCost > 0 ? Math.floor(targetBudget / lotCost) : 0;
    if (lots < 1) {
      unfilled.push({
        targetDate: item.targetDate,
        reason: "Недостаточно капитала для покупки 1 лота",
      });
      continue;
    }

    const quantity = lots * lotSize;
    const buyAmount = quantity * (cleanPrice + bond.accruedInt);
    const commission = (buyAmount * commissionPercent) / PERCENT_DIVISOR;
    const cost = buyAmount + commission;
    const redemption = quantity * bond.faceValue;
    const priceDiff = quantity * (bond.faceValue - cleanPrice);
    const nkdDiff = -quantity * bond.accruedInt;

    // shortcut: TD-18 — coupon by payment date, record date not modeled
    const activeCoupons = bond.coupons.filter(
      (coupon) => coupon.valueRub > 0
        && coupon.date > params.startDate
        && coupon.date <= matDate,
    );
    const coupons = quantity * activeCoupons.reduce((sum, c) => sum + c.valueRub, 0);

    const rungWarn = rungWarnings(bond, params.startDate, matDate);
    rungs.push({
      index: item.index,
      targetDate: item.targetDate,
      bond,
      lots,
      quantity,
      cost,
      accruedInt: quantity * bond.accruedInt,
      coupons,
      redemption,
      profitBeforeTax: coupons + priceDiff + nkdDiff - commission,
      ytmPercent: item.ytmPercent,
      warnings: rungWarn,
    });

    for (const coupon of activeCoupons) {
      const year = Number(coupon.date.slice(0, 4));
      const row = byYear.get(year) ?? { couponIncome: 0, priceResult: 0, nkdResult: 0, commissions: 0 };
      row.couponIncome += quantity * coupon.valueRub;
      byYear.set(year, row);
    }

    const matYear = Number(matDate.slice(0, 4));
    const saleRow = byYear.get(matYear)
      ?? { couponIncome: 0, priceResult: 0, nkdResult: 0, commissions: 0 };
    saleRow.priceResult += priceDiff;
    saleRow.nkdResult += nkdDiff;
    saleRow.commissions += commission;
    byYear.set(matYear, saleRow);
  }

  // shortcut: TD-17 — one combined tax base per calendar year, no loss carryforward
  const yearTaxes: BondYearTax[] = [...byYear.keys()]
    .sort((a, b) => a - b)
    .map((year) => {
      const row = byYear.get(year);
      const couponIncome = row?.couponIncome ?? 0;
      const priceResult = row?.priceResult ?? 0;
      const nkdResult = row?.nkdResult ?? 0;
      const commissions = row?.commissions ?? 0;
      const taxableBase = Math.max(0, couponIncome + priceResult + nkdResult - commissions);
      const taxAmount = params.noTax || taxableBase <= 0
        ? 0
        : applyProgressiveTax(taxableBase);
      return { year, couponIncome, priceResult, nkdResult, commissions, taxableBase, taxAmount };
    });

  const totalInvested = rungs.reduce((sum, rung) => sum + rung.cost, 0);
  const totalCoupons = rungs.reduce((sum, rung) => sum + rung.coupons, 0);
  const totalRedemption = rungs.reduce((sum, rung) => sum + rung.redemption, 0);
  const profitBeforeTax = rungs.reduce((sum, rung) => sum + rung.profitBeforeTax, 0);
  const taxAmount = yearTaxes.reduce((sum, row) => sum + row.taxAmount, 0);
  const leftoverCash = Math.max(0, capital - totalInvested);
  const weightedYield = rungs.reduce((sum, rung) => sum + rung.cost * rung.ytmPercent, 0);
  const averageYieldPercent = totalInvested > 0 ? weightedYield / totalInvested : 0;

  // shortcut: TD-19 — no issuer concentration limit (emitent id absent from TQCB)
  // shortcut: TD-20 — coupons are not reinvested into new rungs
  for (const rung of rungs) {
    for (const warning of rung.warnings) warnings.push(`Ступень ${rung.index}: ${warning}`);
  }
  for (const gap of unfilled) {
    warnings.push(`Ступень на ${gap.targetDate} не заполнена: ${gap.reason}`);
  }
  if (leftoverCash > 0) warnings.push(`Остаток cash: ${leftoverCash.toFixed(2)} ₽`);
  if (rungs.length === 0) warnings.push("Ни одна ступень не заполнена");

  return {
    rungs,
    unfilled,
    totalInvested,
    leftoverCash,
    totalCoupons,
    totalRedemption,
    profitBeforeTax,
    yearTaxes,
    taxAmount,
    netProfit: profitBeforeTax - taxAmount,
    averageYieldPercent,
    warnings,
  };
}
