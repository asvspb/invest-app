/**
 * @fileoverview Bond ladder model: manual/auto rungs, lot allocation, portfolio NDFL.
 * Pure function: no DOM, no fetch, no Date.now().
 */

import { applyProgressiveTax } from "./tax";
import type { BondIssDetails } from "./bond-moex";
import type { BondYearTax } from "./bonds-v2";
import { buildLadderRung, type RungCalcResult } from "./bond-ladder-rung";
import { calculateXirr } from "./bond-xirr";
import {
  buildBaseCashflows, ladderHorizon, simulateLadderReinvest,
  type LadderReinvestConfig, type LadderReinvestResult,
} from "./bond-ladder-reinvest";

const PERCENT_DIVISOR = 100;

export interface LadderRungInput {
  index: number;
  targetDate: string;
  bond: BondIssDetails;
  ytmPercent: number;
  lotSize: number;
  isManual?: boolean;
  manualId?: string;
  fixedQuantity?: number;
  buyPricePercent?: number;
  buyNkd?: number;
  buyDate?: string;
  commissionPercent?: number;
}

export interface LadderCalcParams {
  capital: number;
  rungCount: number;
  startDate: string;
  brokerCommissionPercent: number;
  noTax: boolean;
  rungs: LadderRungInput[];
  unfilled: Array<{ targetDate: string; reason: string }>;
  /** Budget mode: fixed rouble budget per auto rung. */
  autoBudgetPerRung?: number;
  /** Optional coupon-reinvestment scenario; absent/"none" keeps legacy behaviour. */
  reinvest?: LadderReinvestConfig;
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
  buyDate: string;
  isManual: boolean;
  manualId?: string;
  warnings: string[];
}

export interface LadderResult {
  rungs: LadderRung[];
  unfilled: Array<{ targetDate: string; reason: string }>;
  totalInvested: number;
  leftoverCash: number;
  overBudget: number;
  totalCoupons: number;
  totalRedemption: number;
  profitBeforeTax: number;
  yearTaxes: BondYearTax[];
  taxAmount: number;
  netProfit: number;
  averageYieldPercent: number;
  /** Annualised money-weighted return on base ladder cashflows; null when undefined. */
  xirrPercent: number | null;
  warnings: string[];
  /** Filled only when params.reinvest.mode is "buffer" or "nearest_rung". */
  reinvest?: LadderReinvestResult;
}

function positiveOrZero(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Calculate one ladder and aggregate NDFL once per calendar year across all rungs. */
export function calculateLadder(params: LadderCalcParams): LadderResult {
  const capital = positiveOrZero(params.capital);
  const commissionPercent = positiveOrZero(params.brokerCommissionPercent);
  const unfilled = [...params.unfilled];

  const manualInputs = params.rungs.filter((rung) => rung.isManual === true);
  const autoInputs = params.rungs.filter((rung) => rung.isManual !== true);
  const built: RungCalcResult[] = [];
  let manualCost = 0;

  for (const item of manualInputs) {
    const result = buildLadderRung({
      index: item.index,
      targetDate: item.targetDate,
      bond: item.bond,
      ytmPercent: item.ytmPercent,
      lotSize: item.lotSize,
      isManual: true,
      manualId: item.manualId,
      quantity: item.fixedQuantity ?? 0,
      pricePercent: item.buyPricePercent ?? item.bond.pricePercent ?? 0,
      nkd: item.buyNkd ?? item.bond.accruedInt,
      buyDate: item.buyDate ?? params.startDate,
      commissionPercent: item.commissionPercent ?? commissionPercent,
    });
    if (result === null) {
      unfilled.push({ targetDate: item.targetDate, reason: "Нет цены или количества" });
      continue;
    }
    manualCost += result.rung.cost;
    built.push(result);
  }

  const remainingCapital = Math.max(0, capital - manualCost);
  const overBudget = Math.max(0, manualCost - capital);
  const targetBudget = params.autoBudgetPerRung
    ?? (params.rungCount > 0 ? remainingCapital / params.rungCount : 0);

  for (const item of autoInputs) {
    const { bond } = item;
    const price = bond.pricePercent;
    if (bond.matDate === null || price === null || price <= 0 || bond.faceValue <= 0) {
      unfilled.push({ targetDate: item.targetDate, reason: "Нет цены или даты погашения" });
      continue;
    }

    const cleanPrice = (bond.faceValue * price) / PERCENT_DIVISOR;
    const lotSize = Math.max(1, item.lotSize);
    const lotCost =
      lotSize * (cleanPrice + bond.accruedInt) * (1 + commissionPercent / PERCENT_DIVISOR);
    const lots = lotCost > 0 && targetBudget > 0 ? Math.floor(targetBudget / lotCost) : 0;
    if (lots < 1) {
      unfilled.push({
        targetDate: item.targetDate,
        reason: "Недостаточно капитала для покупки 1 лота",
      });
      continue;
    }

    const result = buildLadderRung({
      index: item.index,
      targetDate: item.targetDate,
      bond,
      ytmPercent: item.ytmPercent,
      lotSize,
      isManual: false,
      quantity: lots * lotSize,
      pricePercent: price,
      nkd: bond.accruedInt,
      buyDate: params.startDate,
      commissionPercent,
    });
    if (result === null) {
      unfilled.push({ targetDate: item.targetDate, reason: "Нет цены или количества" });
      continue;
    }
    built.push(result);
  }

  const byYear = new Map<number, {
    couponIncome: number;
    priceResult: number;
    nkdResult: number;
    commissions: number;
  }>();

  for (const { rung, coupons, priceDiff, nkdDiff, commission } of built) {
    for (const coupon of coupons) {
      const year = Number(coupon.date.slice(0, 4));
      const row = byYear.get(year)
        ?? { couponIncome: 0, priceResult: 0, nkdResult: 0, commissions: 0 };
      row.couponIncome += rung.quantity * coupon.valueRub;
      byYear.set(year, row);
    }
    const matDate = rung.bond.matDate;
    if (matDate !== null) {
      const matYear = Number(matDate.slice(0, 4));
      const saleRow = byYear.get(matYear)
        ?? { couponIncome: 0, priceResult: 0, nkdResult: 0, commissions: 0 };
      saleRow.priceResult += priceDiff;
      saleRow.nkdResult += nkdDiff;
      saleRow.commissions += commission;
      byYear.set(matYear, saleRow);
    }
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

  const rungs = built.map((item) => item.rung);
  const totalInvested = rungs.reduce((sum, rung) => sum + rung.cost, 0);
  const totalCoupons = rungs.reduce((sum, rung) => sum + rung.coupons, 0);
  const totalRedemption = rungs.reduce((sum, rung) => sum + rung.redemption, 0);
  const profitBeforeTax = rungs.reduce((sum, rung) => sum + rung.profitBeforeTax, 0);
  const taxAmount = yearTaxes.reduce((sum, row) => sum + row.taxAmount, 0);
  const leftoverCash = Math.max(0, capital - totalInvested);
  const weightedYield = rungs.reduce((sum, rung) => sum + rung.cost * rung.ytmPercent, 0);
  const averageYieldPercent = totalInvested > 0 ? weightedYield / totalInvested : 0;

  const horizonDate = ladderHorizon(rungs);
  const xirrPercent = horizonDate === null
    ? null
    : calculateXirr(buildBaseCashflows(rungs, yearTaxes, horizonDate));

  // shortcut: TD-19 — no issuer concentration limit (emitent id absent from TQCB)
  const warnings: string[] = [];
  for (const rung of rungs) {
    const label = rung.isManual ? "Ручная ступень" : `Ступень ${rung.index}`;
    for (const warning of rung.warnings) warnings.push(`${label}: ${warning}`);
  }
  for (const gap of unfilled) {
    warnings.push(`Ступень на ${gap.targetDate} не заполнена: ${gap.reason}`);
  }
  if (overBudget > 0) {
    warnings.push(`Ручные ступени превышают капитал на ${overBudget.toFixed(2)} ₽`);
  }
  if (leftoverCash > 0) warnings.push(`Остаток cash: ${leftoverCash.toFixed(2)} ₽`);
  if (rungs.length === 0) warnings.push("Ни одна ступень не заполнена");

  const result: LadderResult = {
    rungs,
    unfilled,
    totalInvested,
    leftoverCash,
    overBudget,
    totalCoupons,
    totalRedemption,
    profitBeforeTax,
    yearTaxes,
    taxAmount,
    netProfit: profitBeforeTax - taxAmount,
    averageYieldPercent,
    xirrPercent,
    warnings,
  };
  const reinvest = simulateLadderReinvest(params, result);
  return reinvest === null ? result : { ...result, reinvest };
}
