/**
 * @fileoverview Deposit (вклад) calculation — pure function, no DOM.
 * Перенесено из legacy DOM-модуля вклада, удалённого 02.12.2026.
 */

import type { TaxResult } from "./types";
import { calculateTax } from "./tax";

export interface DepositParams {
  initialAmount: number;
  months: number;
  annualPercent: number;
  monthlyDeposit: number;
  reinvest: boolean;
  cbrRate: number;
  /** Эскроу или ставка ≤1% — доход не облагается. */
  noTax: boolean;
  /** Собирать помесячную детализацию (для модалки «Показать вычисление»). */
  showDetails: boolean;
}

export interface DepositMonth {
  month: number;
  profit: number;
  reinvested: boolean;
  deposit: number;
  endBalance: number;
}

export interface DepositResult {
  totalProfit: number;
  monthlyProfit: number;
  yearlyProfit: number;
  initialAmount: number;
  totalDeposits: number;
  /** initial + deposits + profit (до налога). */
  totalDeposit: number;
  tax: TaxResult;
  /** На руках после налога. */
  finalAmount: number;
  months: DepositMonth[];
}

const MONTHS_PER_YEAR = 12;
const PERCENT_DIVISOR = 100;
const nonNeg = (v: number): number => (Number.isFinite(v) && v > 0 ? v : 0);

/** Zero tax result for эскроу / ставка ≤1%. */
const NO_TAX: TaxResult = { yearlyLimit: 0, taxableIncome: 0, taxAmount: 0, taxFreeUsed: 0 };

export function calculateDeposit(params: DepositParams): DepositResult {
  const { reinvest, noTax, showDetails } = params;
  const initialAmount = nonNeg(params.initialAmount);
  const months = Math.floor(nonNeg(params.months));
  const annualPercent = nonNeg(params.annualPercent);
  const monthlyDeposit = nonNeg(params.monthlyDeposit);
  const cbrRate = nonNeg(params.cbrRate);

  let totalAmount = initialAmount;
  let totalProfit = 0;
  let totalDeposits = 0;
  let maxBalance = initialAmount;
  const monthlyPercent = annualPercent / MONTHS_PER_YEAR / PERCENT_DIVISOR;

  const profitByYear: number[] = [];
  let currentYearProfit = 0;
  let monthInYear = 0;
  const monthDetails: DepositMonth[] = [];

  for (let month = 1; month <= months; month += 1) {
    const profit = totalAmount * monthlyPercent;
    totalProfit += profit;
    currentYearProfit += profit;
    monthInYear += 1;

    if (monthInYear === MONTHS_PER_YEAR || month === months) {
      profitByYear.push(currentYearProfit);
      currentYearProfit = 0;
      monthInYear = 0;
    }

    if (reinvest) {
      totalAmount += profit;
    }

    totalAmount += monthlyDeposit;
    totalDeposits += monthlyDeposit;
    maxBalance = Math.max(maxBalance, totalAmount);

    if (showDetails) {
      monthDetails.push({
        month,
        profit,
        reinvested: reinvest,
        deposit: monthlyDeposit,
        endBalance: totalAmount,
      });
    }
  }

  const tax = noTax ? NO_TAX : calculateTax(profitByYear, maxBalance, cbrRate);
  const totalDeposit = initialAmount + totalDeposits + totalProfit;

  const monthlyProfit = months > 0 ? totalProfit / months : 0;
  return {
    totalProfit,
    monthlyProfit,
    yearlyProfit: monthlyProfit * MONTHS_PER_YEAR,
    initialAmount,
    totalDeposits,
    totalDeposit,
    tax,
    finalAmount: totalDeposit - tax.taxAmount,
    months: monthDetails,
  };
}
