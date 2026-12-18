/**
 * @fileoverview Чистое ядро расчёта валютных и замещающих облигаций:
 * прибыль в валюте и ₽, 3-факторное разложение, 4 налоговых режима,
 * НДФЛ с валютной переоценки, таблица сценариев курса. Pure functions.
 */

import { parseIsoDate } from "./bond-dates";
import { normalizeFaceUnit } from "./bond-moex-raw";
import { calcTaxPlan } from "./bond-fx-tax";
import {
  DAY_MS, DAYS_PER_YEAR, FX_SCENARIO_LABELS, FX_SCENARIO_MULTIPLIERS, PERCENT_DIVISOR,
  type FxBondCoupon, type FxBondEvent, type FxBondParams, type FxBondResult, type FxScenarioRow,
} from "./bond-fx-types";
import type { BondYearTax } from "./bonds-v2";

export {
  PERCENT_DIVISOR, DAY_MS, DAYS_PER_YEAR, NDFL_2027_START_YEAR, LDV_MIN_YEARS,
  FX_SCENARIO_MULTIPLIERS, FX_SCENARIO_LABELS, BOND_FX_UI_TEXT,
  type FxBondTaxMode, type FxBondCoupon, type FxBondParams, type FxBondDecomposition,
  type FxBondEvent, type FxBondResult, type FxScenarioRow,
} from "./bond-fx-types";
const positiveOrZero = (v: number): number => (Number.isFinite(v) && v > 0 ? v : 0);
const round2 = (v: number): number => Math.round(v * 100) / 100;

/** Валюта номинала не рублёвая (USD / CNY / EUR / ...). */
export function isFxBond(faceUnit: string | null | undefined): boolean {
  return normalizeFaceUnit(faceUnit) !== "RUB";
}

/** ACCRUEDINT с ISS пришёл в рублях (SUR/RUB-расчёты борды), иначе — в валюте номинала. */
export function isRubSettlementCurrency(currencyId: string | null | undefined): boolean {
  if (currencyId === null || currencyId === undefined || currencyId.trim() === "") return true;
  const code = currencyId.trim().toUpperCase();
  return code === "RUB" || code === "SUR";
}

/** Полных календарных лет между датами (минимум 0). */
export function fullHoldingYears(buyDate: string, sellDate: string): number {
  if (parseIsoDate(buyDate) === null || parseIsoDate(sellDate) === null) return 0;
  const years = Number(sellDate.slice(0, 4)) - Number(buyDate.slice(0, 4));
  return Math.max(0, years - (sellDate.slice(5) < buyDate.slice(5) ? 1 : 0));
}

/** Линейная интерполяция курса между курсом покупки и курсом продажи (кламп t ∈ [0, 1]). */
export function interpolateFxRate(
  date: string, buyDate: string, sellDate: string, buyFxRate: number, sellFxRate: number,
): number {
  const buyMs = parseIsoDate(buyDate), sellMs = parseIsoDate(sellDate), ms = parseIsoDate(date);
  if (buyMs === null || sellMs === null || ms === null || sellMs <= buyMs) return buyFxRate;
  const t = Math.min(1, Math.max(0, (ms - buyMs) / (sellMs - buyMs)));
  return buyFxRate + (sellFxRate - buyFxRate) * t;
}

interface CoreNumbers {
  qty: number;
  buyFx: number;
  sellFx: number;
  buyCleanFx: number;
  sellCleanFx: number;
  buyCommissionFx: number;
  sellCommissionFx: number;
  totalCommissionFx: number;
  totalInvestedFx: number;
  sellAmountFx: number;
  datesValid: boolean;
  holdingDays: number;
  years: number;
  fullYears: number;
  sellYear: number | null;
  activeCoupons: FxBondCoupon[];
  totalCouponsFx: number;
  totalCouponsRub: number;
  couponRubByYear: Map<number, number>;
  bodyFxPartRub: number;
  nkdFxPartRub: number;
  fxRevaluationRub: number;
  commissionsRub: number;
  profitBeforeTaxRub: number;
  saleProfitRub: number;
  priceDiffFx: number;
  nkdDiffFx: number;
  profitBeforeTaxFx: number;
}

function computeCore(p: FxBondParams): CoreNumbers {
  const qty = positiveOrZero(p.quantity);
  const face = positiveOrZero(p.faceValueFx);
  const buyFx = positiveOrZero(p.buyFxRate);
  const sellFx = positiveOrZero(p.sellFxRate);
  const buyNkdFx = positiveOrZero(p.buyNkdFx);
  const sellNkdFx = positiveOrZero(p.sellNkdFx);
  const commPct = positiveOrZero(p.brokerCommissionPercent);
  const buyCleanFx = (face * positiveOrZero(p.buyPricePercent)) / PERCENT_DIVISOR;
  const sellCleanFx = (face * positiveOrZero(p.sellPricePercent)) / PERCENT_DIVISOR;
  const buyAmountFx = qty * (buyCleanFx + buyNkdFx);
  const buyCommissionFx = (buyAmountFx * commPct) / PERCENT_DIVISOR;
  const sellAmountFx = qty * (sellCleanFx + sellNkdFx);
  const sellCommissionFx = (sellAmountFx * commPct) / PERCENT_DIVISOR;
  const totalCommissionFx = buyCommissionFx + sellCommissionFx;
  const totalInvestedFx = buyAmountFx + buyCommissionFx;

  const buyMs = parseIsoDate(p.buyDate), sellMs = parseIsoDate(p.sellDate);
  const datesValid = buyMs !== null && sellMs !== null && sellMs > buyMs;
  const holdingDays = datesValid && buyMs !== null && sellMs !== null ? (sellMs - buyMs) / DAY_MS : 0;
  const sellYear = datesValid ? Number(p.sellDate.slice(0, 4)) : null;
  const activeCoupons = datesValid
    ? p.coupons
        .filter((c) => parseIsoDate(c.date) !== null && c.valueFx > 0
          && c.date > p.buyDate && c.date <= p.sellDate)
        .sort((a, b) => a.date.localeCompare(b.date))
    : [];
  const totalCouponsFx = activeCoupons.reduce((sum, c) => sum + qty * c.valueFx, 0);
  const couponRubByYear = new Map<number, number>();
  let totalCouponsRub = 0;
  for (const coupon of activeCoupons) {
    const rate = interpolateFxRate(coupon.date, p.buyDate, p.sellDate, buyFx, sellFx);
    const amountRub = qty * coupon.valueFx * rate;
    const year = Number(coupon.date.slice(0, 4));
    couponRubByYear.set(year, (couponRubByYear.get(year) ?? 0) + amountRub);
    totalCouponsRub += amountRub;
  }

  const bodyFxPartRub = qty * (sellCleanFx - buyCleanFx) * sellFx;
  const nkdFxPartRub = qty * (sellNkdFx - buyNkdFx) * sellFx;
  const fxRevaluationRub = qty * (buyCleanFx + buyNkdFx) * (sellFx - buyFx);
  const commissionsRub = buyCommissionFx * buyFx + sellCommissionFx * sellFx;
  const profitBeforeTaxRub = bodyFxPartRub + nkdFxPartRub + fxRevaluationRub + totalCouponsRub - commissionsRub;
  const priceDiffFx = qty * (sellCleanFx - buyCleanFx);
  const nkdDiffFx = qty * (sellNkdFx - buyNkdFx);
  const profitBeforeTaxFx = priceDiffFx + nkdDiffFx + totalCouponsFx - totalCommissionFx;
  return {
    qty, buyFx, sellFx, buyCleanFx, sellCleanFx, buyCommissionFx, sellCommissionFx,
    totalCommissionFx, totalInvestedFx, sellAmountFx, datesValid, holdingDays,
    years: holdingDays / DAYS_PER_YEAR, fullYears: fullHoldingYears(p.buyDate, p.sellDate),
    sellYear, activeCoupons, totalCouponsFx, totalCouponsRub, couponRubByYear,
    bodyFxPartRub, nkdFxPartRub, fxRevaluationRub, commissionsRub, profitBeforeTaxRub,
    saleProfitRub: profitBeforeTaxRub - totalCouponsRub, priceDiffFx, nkdDiffFx, profitBeforeTaxFx,
  };
}

function rateForYear(year: number, sellYear: number | null, p: FxBondParams): number {
  return year === sellYear ? p.sellFxRate
    : interpolateFxRate(`${year}-12-31`, p.buyDate, p.sellDate, p.buyFxRate, p.sellFxRate);
}

function buildEvents(
  p: FxBondParams,
  data: {
    sellYear: number | null;
    activeCoupons: FxBondCoupon[];
    sellAmountFx: number;
    sellCommissionFx: number;
    totalInvestedRub: number;
    yearTaxes: BondYearTax[];
  },
): FxBondEvent[] {
  interface Draft { date: string; order: number; type: FxBondEvent["type"]; label: string; fxRate: number; amountFx: number }
  const drafts: Draft[] = data.activeCoupons.map((coupon) => {
    const fxRate = interpolateFxRate(coupon.date, p.buyDate, p.sellDate, p.buyFxRate, p.sellFxRate);
    return { date: coupon.date, order: 1, type: "coupon", label: "Купон", fxRate, amountFx: p.quantity * coupon.valueFx };
  });
  drafts.push({
    date: p.sellDate, order: 2, type: "sell", label: "Продажа / погашение",
    fxRate: p.sellFxRate, amountFx: data.sellAmountFx - data.sellCommissionFx,
  });
  for (const row of data.yearTaxes) {
    if (row.taxAmount <= 0) continue;
    const fxRate = rateForYear(row.year, data.sellYear, p);
    drafts.push({
      date: row.year === data.sellYear ? p.sellDate : `${row.year}-12-31`, order: 3,
      type: "tax", label: `НДФЛ за ${row.year}`, fxRate, amountFx: fxRate > 0 ? -row.taxAmount / fxRate : 0,
    });
  }
  drafts.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);
  let running = -data.totalInvestedRub;
  return drafts.map((draft, index) => {
    const amountRub = draft.amountFx * draft.fxRate;
    running += amountRub;
    return {
      index: index + 1, type: draft.type, label: draft.label, date: draft.date,
      fxRate: draft.fxRate, amountFx: draft.amountFx, amountRub, cumulativeRub: running,
    };
  });
}

/** Полный расчёт валютной/замещающей облигации: валюта, ₽, налоги, разложение. */
export function calculateFxBond(params: FxBondParams): FxBondResult {
  const c = computeCore(params);
  const baseCtx = {
    couponRubByYear: c.couponRubByYear, sellYear: c.sellYear, saleProfitRub: c.saleProfitRub,
    profitBeforeTaxRub: c.profitBeforeTaxRub, totalCouponsRub: c.totalCouponsRub,
    bodyFxPartRub: c.bodyFxPartRub, nkdFxPartRub: c.nkdFxPartRub,
    commissionsRub: c.commissionsRub, fullYears: c.fullYears, mode: params.taxMode,
  };
  const plan = calcTaxPlan(baseCtx);
  const planNoReval = calcTaxPlan({ ...baseCtx, saleProfitOverride: c.saleProfitRub - c.fxRevaluationRub });
  const regularTaxRub = calcTaxPlan({ ...baseCtx, mode: "regular" }).taxAmountRub;
  const taxAmountRub = plan.taxAmountRub;
  const revalTaxRub = Math.max(0, taxAmountRub - planNoReval.taxAmountRub);

  const taxAmountFx = plan.yearTaxes.reduce((sum, row) => {
    if (row.taxAmount <= 0) return sum;
    const rate = rateForYear(row.year, c.sellYear, params);
    return sum + (rate > 0 ? row.taxAmount / rate : 0);
  }, 0);
  const totalInvestedRub = c.totalInvestedFx * c.buyFx;
  const netProfitFx = c.profitBeforeTaxFx - taxAmountFx;
  const netProfitRub = c.profitBeforeTaxRub - taxAmountRub;
  const periodYieldFxPct = c.totalInvestedFx > 0 ? (netProfitFx / c.totalInvestedFx) * PERCENT_DIVISOR : 0;
  const annualYieldFxPct = c.years > 0 ? periodYieldFxPct / c.years : 0;
  const annualYieldBeforeTaxFxPct = c.totalInvestedFx > 0 && c.years > 0
    ? (c.profitBeforeTaxFx / c.totalInvestedFx) * PERCENT_DIVISOR / c.years : 0;
  const periodYieldRubPct = totalInvestedRub > 0 ? (netProfitRub / totalInvestedRub) * PERCENT_DIVISOR : 0;
  const annualYieldRubPct = c.years > 0 ? periodYieldRubPct / c.years : 0;
  const events = params.showDetails && c.datesValid
    ? buildEvents(params, {
        sellYear: c.sellYear, activeCoupons: c.activeCoupons, sellAmountFx: c.sellAmountFx,
        sellCommissionFx: c.sellCommissionFx, totalInvestedRub, yearTaxes: plan.yearTaxes,
      })
    : [];

  return {
    faceUnit: params.faceUnit,
    holdingDays: c.holdingDays, fullYears: c.fullYears, couponCount: c.activeCoupons.length,
    taxMode: params.taxMode, taxModeEffective: plan.effective,
    totalInvestedFx: c.totalInvestedFx, totalCouponsFx: c.totalCouponsFx,
    priceDiffFx: c.priceDiffFx, nkdDiffFx: c.nkdDiffFx, totalCommissionFx: c.totalCommissionFx,
    profitBeforeTaxFx: c.profitBeforeTaxFx, taxAmountFx, netProfitFx,
    finalAmountFx: c.totalInvestedFx + netProfitFx,
    annualYieldBeforeTaxFxPct, periodYieldFxPct, annualYieldFxPct,
    fxYieldDragPp: annualYieldBeforeTaxFxPct - annualYieldFxPct,
    totalInvestedRub, totalCouponsRub: c.totalCouponsRub, priceResultRub: c.bodyFxPartRub,
    nkdResultRub: c.nkdFxPartRub, totalCommissionRub: c.commissionsRub,
    profitBeforeTaxRub: c.profitBeforeTaxRub, taxAmountRub, revalTaxRub, regularTaxRub,
    taxSavedVsRegularRub: Math.max(0, regularTaxRub - taxAmountRub),
    ldvExemptionUsedRub: plan.ldvUsed, netProfitRub, finalAmountRub: totalInvestedRub + netProfitRub,
    periodYieldRubPct, annualYieldRubPct,
    decomposition: {
      bodyFxPartRub: c.bodyFxPartRub, nkdFxPartRub: c.nkdFxPartRub,
      fxRevaluationRub: c.fxRevaluationRub, couponsRub: c.totalCouponsRub,
      commissionsRub: c.commissionsRub,
    },
    yearTaxes: plan.yearTaxes, taxWarnings: plan.warnings, events,
  };
}

/** Пять сценариев курса продажи: множители от курса покупки. */
export function buildFxScenarios(params: FxBondParams): FxScenarioRow[] {
  return FX_SCENARIO_MULTIPLIERS.map((multiplier, index) => {
    const sellFxRate = round2(params.buyFxRate * multiplier);
    const result = calculateFxBond({ ...params, sellFxRate, showDetails: false });
    return {
      label: FX_SCENARIO_LABELS[index] ?? String(multiplier),
      multiplier,
      sellFxRate,
      finalAmountRub: result.finalAmountRub,
      annualYieldRubPct: result.annualYieldRubPct,
      annualYieldFxPct: result.annualYieldFxPct,
      taxAmountRub: result.taxAmountRub,
      revalTaxRub: result.revalTaxRub,
      taxSavedVsRegularRub: result.taxSavedVsRegularRub,
    };
  });
}
