/**
 * @fileoverview Retail metrics — pure function, no DOM.
 * Перенесено из legacy DOM-модуля ретейла, удалённого 02.12.2026.
 */

import type { RetailMetrics } from "./types";

const MONTHS_PER_YEAR = 12;
const PERCENT = 100;

export function calculateRetailMetrics(
  revenue: number,
  cost: number,
  expenses: number,
  period: number,
): RetailMetrics {
  const profit = revenue - cost - expenses;
  const invested = cost + expenses;
  const markup = cost > 0 ? (profit / cost) * PERCENT : 0;
  const margin = revenue > 0 ? (profit / revenue) * PERCENT : 0;
  const roi = invested > 0 ? (profit / invested) * PERCENT : 0;
  const yearlyYield = period > 0 ? (roi * MONTHS_PER_YEAR) / period : 0;
  return { profit, markup, margin, roi, yearlyYield };
}
