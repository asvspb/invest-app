/**
 * @fileoverview Налоговый план валютной/замещающей облигации: 4 режима
 * (regular / ldv / iis3 / none) по календарным годам, шкала 2026 vs 363-ФЗ 2027+.
 * Pure functions; вызывается из calculateFxBond.
 */

import { applyProgressiveTax, applyProgressiveTax2027 } from "./tax";
import {
  IIS3_MIN_YEARS, IIS3_PROFIT_EXEMPTION_MAX_RUB, LDV_ANNUAL_EXEMPTION_RUB,
} from "./advisor-tax";
import {
  BOND_FX_UI_TEXT, LDV_MIN_YEARS, NDFL_2027_START_YEAR,
  type FxBondTaxMode,
} from "./bond-fx-types";
import type { BondYearTax } from "./bonds-v2";

export interface TaxContext {
  couponRubByYear: Map<number, number>;
  sellYear: number | null;
  saleProfitRub: number;
  profitBeforeTaxRub: number;
  totalCouponsRub: number;
  bodyFxPartRub: number;
  nkdFxPartRub: number;
  commissionsRub: number;
  fullYears: number;
  mode: FxBondTaxMode;
}

export interface TaxPlan {
  yearTaxes: BondYearTax[];
  taxAmountRub: number;
  effective: FxBondTaxMode;
  ldvUsed: number;
  warnings: string[];
}

function taxForYear(year: number, base: number): number {
  return year >= NDFL_2027_START_YEAR ? applyProgressiveTax2027(base) : applyProgressiveTax(base);
}

function regularRows(ctx: TaxContext, applyTax: boolean): BondYearTax[] {
  const years = new Set(ctx.couponRubByYear.keys());
  if (ctx.sellYear !== null) years.add(ctx.sellYear);
  return [...years].sort((a, b) => a - b).map((year) => {
    const isSell = year === ctx.sellYear;
    const couponIncome = ctx.couponRubByYear.get(year) ?? 0;
    const taxableBase = Math.max(0, couponIncome + (isSell ? ctx.saleProfitRub : 0));
    return {
      year,
      couponIncome,
      priceResult: isSell ? ctx.bodyFxPartRub : 0,
      nkdResult: isSell ? ctx.nkdFxPartRub : 0,
      commissions: isSell ? ctx.commissionsRub : 0,
      taxableBase,
      taxAmount: applyTax && taxableBase > 0 ? taxForYear(year, taxableBase) : 0,
    };
  });
}

interface TaxInputs extends TaxContext {
  /** Подмена saleProfitRub (для расчёта «без валютной переоценки»). */
  saleProfitOverride?: number;
}

/** Налоговый план по выбранному режиму; чистая функция. */
export function calcTaxPlan(input: TaxInputs): TaxPlan {
  const ctx: TaxContext = input.saleProfitOverride === undefined
    ? input
    : { ...input, saleProfitRub: input.saleProfitOverride };
  const sum = (rows: BondYearTax[]): number => rows.reduce((acc, row) => acc + row.taxAmount, 0);
  if (ctx.mode === "none") {
    return { yearTaxes: regularRows(ctx, false), taxAmountRub: 0, effective: "none", ldvUsed: 0, warnings: [] };
  }
  if (ctx.mode === "iis3") {
    const totalProfit = ctx.totalCouponsRub + ctx.saleProfitRub;
    const taxableBase = Math.max(0, totalProfit - IIS3_PROFIT_EXEMPTION_MAX_RUB);
    const taxAmount = ctx.sellYear === null || taxableBase <= 0 ? 0 : taxForYear(ctx.sellYear, taxableBase);
    const row: BondYearTax = {
      year: ctx.sellYear ?? 0, couponIncome: ctx.totalCouponsRub, priceResult: ctx.bodyFxPartRub,
      nkdResult: ctx.nkdFxPartRub, commissions: ctx.commissionsRub, taxableBase, taxAmount,
    };
    const warnings = ctx.fullYears < IIS3_MIN_YEARS ? [BOND_FX_UI_TEXT.WARN_IIS3_SHORT] : [];
    return { yearTaxes: [row], taxAmountRub: taxAmount, effective: "iis3", ldvUsed: 0, warnings };
  }
  if (ctx.mode === "ldv" && ctx.fullYears >= LDV_MIN_YEARS) {
    const ldvUsed = ctx.saleProfitRub > 0
      ? Math.min(ctx.saleProfitRub, ctx.fullYears * LDV_ANNUAL_EXEMPTION_RUB) : 0;
    const yearTaxes = regularRows({ ...ctx, saleProfitRub: ctx.saleProfitRub - ldvUsed }, true);
    return { yearTaxes, taxAmountRub: sum(yearTaxes), effective: "ldv", ldvUsed, warnings: [] };
  }
  const warnings = ctx.mode === "ldv" ? [BOND_FX_UI_TEXT.WARN_LDV_SHORT] : [];
  const yearTaxes = regularRows(ctx, true);
  return { yearTaxes, taxAmountRub: sum(yearTaxes), effective: "regular", ldvUsed: 0, warnings };
}
