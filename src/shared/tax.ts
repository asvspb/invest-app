/**
 * @fileoverview NDFL (НДФЛ) calculation — progressive rates, ст. 214.2 НК РФ.
 * Pure function: numbers in → TaxResult out. No DOM.
 *
 * Phase A (2026-07): THRESHOLD_13_PCT = 2.4M, no 13% floor on CBR rate,
 * tax-free base = 1_000_000 × CBR rate (ignores maxBalance), threshold
 * applied per year (not cumulative).
 *
 * 2027 (!): 363-ФЗ от 30.11.2026 spreads the five-step scale (13/15/18/20/22%)
 * over passive income. The 2025–2026 scale stays the default for current-year
 * calculators; 2027+ callers opt in via applyProgressiveTax2027().
 * Scale constants come from a secondary digest — verify against the law text
 * and ФНС clarifications before relying on them (TD-25).
 */

import type { TaxResult } from "./types";

const TAX_FREE_MAX = 1_000_000;

// Shared progressive-rate constants — reused by property tax (ст. 220) & retail.
// 13% up to 2.4M, 15% above — same bracket for deposits (ст. 214.2) and property.
export const TAX_BRACKET_THRESHOLD = 2_400_000;
export const TAX_RATE_13 = 0.13;
export const TAX_RATE_15 = 0.15;

/** 2027 (363-ФЗ) bracket boundaries for passive income, ₽ per year. */
export const NDFL_2027_15_FROM = 5_000_000;
export const NDFL_2027_18_FROM = 20_000_000;
export const NDFL_2027_20_FROM = 50_000_000;
export const TAX_RATE_18 = 0.18;
export const TAX_RATE_20 = 0.2;
export const TAX_RATE_22 = 0.22;

/** One progressive bracket: the slice up to `upTo` (₽) is taxed at `rate`. */
export interface TaxBracket {
  upTo: number;
  rate: number;
}

/** 2025–2026 passive-income scale: 13% up to 2.4M, 15% above. */
export const TAX_SCALE_2026: readonly TaxBracket[] = [
  { upTo: TAX_BRACKET_THRESHOLD, rate: TAX_RATE_13 },
  { upTo: Infinity, rate: TAX_RATE_15 },
];

/** 2027+ passive-income scale: 13/15/18/20/22% (363-ФЗ, требует сверки). */
export const TAX_SCALE_2027: readonly TaxBracket[] = [
  { upTo: TAX_BRACKET_THRESHOLD, rate: TAX_RATE_13 },
  { upTo: NDFL_2027_15_FROM, rate: TAX_RATE_15 },
  { upTo: NDFL_2027_18_FROM, rate: TAX_RATE_18 },
  { upTo: NDFL_2027_20_FROM, rate: TAX_RATE_20 },
  { upTo: Infinity, rate: TAX_RATE_22 },
];

/** Sum progressive slices of `base` over `brackets`; 0 for non-positive base. */
export function applyBrackets(base: number, brackets: readonly TaxBracket[]): number {
  if (base <= 0) return 0;
  let tax = 0;
  let prev = 0;
  for (const bracket of brackets) {
    const slice = Math.min(base, bracket.upTo) - prev;
    if (slice > 0) tax += slice * bracket.rate;
    if (base <= bracket.upTo) break;
    prev = bracket.upTo;
  }
  return tax;
}

/**
 * Apply the 2025–2026 passive-income scale (13% up to 2.4M, 15% above).
 * Shared by deposits (ст. 214.2), property (ст. 217/220) and retail ОСНО.
 * Returns 0 for non-positive base (loss / no income).
 */
export function applyProgressiveTax(base: number): number {
  return applyBrackets(base, TAX_SCALE_2026);
}

/** Общая 5-ступенчатая шкала НДФЛ (п. 1 ст. 224 НК РФ, 176-ФЗ с 01.01.2025): 13/15/18/20/22% на порогах 2.4/5/20/50 млн ₽. */
export function applyProgressiveTax2027(base: number): number {
  return applyBrackets(base, TAX_SCALE_2027);
}

/** Алиас основной шкалы 13–22% (п. 1 ст. 224 НК РФ, 176-ФЗ с 01.01.2025; в т.ч. ИП на ОСНО). */
export const applyGeneralScaleTax = applyProgressiveTax2027;

/**
 * Calculate progressive NDFL across multiple years of profit.
 *
 * @param profitByYear - yearly profits (caller Math.max(profit, 0) for losses).
 * @param _maxBalance  - unused (Phase A: always uses 1_000_000 × cbrRate).
 * @param cbrRate      - CBR key rate (%), no floor applied.
 */
export function calculateTax(
  profitByYear: number[],
  _maxBalance: number,
  cbrRate: number,
): TaxResult {
  const effectiveRate = cbrRate / 100;
  const yearlyTaxFree = TAX_FREE_MAX * effectiveRate;

  let totalTax = 0;
  let totalTaxable = 0;
  let totalTaxFreeUsed = 0;

  for (const yearProfit of profitByYear) {
    if (yearProfit <= yearlyTaxFree) {
      totalTaxFreeUsed += yearProfit;
      continue;
    }

    const taxableForYear = yearProfit - yearlyTaxFree;
    totalTaxable += taxableForYear;
    totalTaxFreeUsed += yearlyTaxFree;

    totalTax += applyProgressiveTax(taxableForYear);
  }

  return {
    yearlyLimit: yearlyTaxFree,
    taxableIncome: totalTaxable,
    taxAmount: totalTax,
    taxFreeUsed: totalTaxFreeUsed,
  };
}
