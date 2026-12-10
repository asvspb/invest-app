/**
 * @fileoverview Real-estate investment profitability core (физлицо, РФ).
 * Pure function: RealestateParams in → RealestateResult out. No DOM, no fetch.
 * Налог продажи — реюз applyProgressiveTax (@shared/tax, ст. 210 п. 6.1: 13/15%).
 * ЛДВ — ст. 217.1 НК РФ (3/5 лет); вычет при продаже — ст. 220 п. 1 подп. 1 (1 млн ₽).
 * Аренда: НПД 4% (лимит 2,4 млн ₽/год) либо НДФЛ по основной базе (13/15).
 * Модель — оценочная (номинальные ₽, без инфляции), допущения см. docs/tech-debt.md.
 */

import { applyProgressiveTax } from "./tax";

export type RentTaxRegime = "npd" | "ndfl";
/** Категория ЛДВ (ст. 217.1 НК РФ). */
export type HoldingCategory = "exempt3y" | "standard5y";

export interface RealestateParams {
  purchasePrice: number; // ₽, цена объекта
  buyCosts: number; // ₽, расходы на приобретение (регистрация, нотариус, риелтор)
  monthlyRent: number; // ₽/мес, аренда gross
  vacancyMonthsPerYear: number; // простой, мес/год, 0..12
  annualCosts: number; // ₽/год операционные (налог на имущество, страховка, управление)
  appreciationPercent: number; // %/год рост стоимости (может быть < 0)
  rentGrowthPercent: number; // %/год индексация аренды (0 = фиксированная)
  sellCostsPercent: number; // % от цены продажи (риелтор при продаже), НЕ уменьшает базу НДФЛ
  horizonYears: number; // целое ≥ 1; продажа в конце горизонта
  rentRegime: RentTaxRegime; // желаемый режим аренды
  holdingCategory: HoldingCategory;
  hasPurchaseDocs: boolean; // true → база = цена продажи − расходы; false → вычет 1 млн ₽
  altRatePercent: number; // альтернативная ставка, %/год (вклад)
}

export interface RentYearRow {
  year: number;
  gross: number;
  tax: number;
  net: number;
}

export interface SaleTaxBlock {
  isExempt: boolean; // ЛДВ выполнен
  holdingYears: number;
  deductionApplied: number; // 1_000_000 при hasPurchaseDocs=false (иначе 0)
  taxableIncome: number; // ≥ 0
  taxAmount: number;
}

export interface RealestateResult {
  invested: number; // purchasePrice + buyCosts
  rentGrossPerYear1: number; // первый год
  grossYieldPercent: number; // grossYear1 / purchasePrice × 100
  rentNetPerYear1: number; // grossYear1 − annualCosts − taxYear1
  netYieldPercent: number; // rentNetYear1 / invested × 100
  rentNetTotal: number;
  rentTaxTotal: number;
  operatingTotal: number; // annualCosts × T
  rentRegimeUsed: RentTaxRegime; // "ndfl", если хоть один год превысил лимит НПД
  years: RentYearRow[]; // T строк (T ≤ 30 — всегда собираем)
  sellPrice: number;
  saleCosts: number;
  saleTax: SaleTaxBlock;
  saleProceeds: number; // sellPrice − saleCosts − saleTax.taxAmount
  totalProfit: number; // rentNetTotal + saleProceeds − invested
  irrPercent: number; // годовой IRR; NaN, если ставка не существует
  altFinal: number; // invested × (1 + alt/100)^T
  altProfit: number; // altFinal − invested
  altDelta: number; // totalProfit − altProfit (₽)
}

// НПД (налог на профессиональный доход): аренда жилья физлицу — 4%.
// Для юрлиц ставка 6% — не моделируем (этап 2, каналы покупки).
const NPD_RATE = 0.04;
/** Лимит дохода НПД в год; выше — этот год считается по НДФЛ. */
const NPD_YEAR_LIMIT = 2_400_000;
/** Вычет при продаже недвижимости, ст. 220 п. 1 подп. 1 (НЕ 250 000 ₽ из asset.ts —
 *  тот для иного имущества). */
const REALTY_DEDUCTION = 1_000_000;
/** Сроки ЛДВ, ст. 217.1 НК РФ (ред. 325-ФЗ, с 2020). */
const LDV_EXEMPT3_YEARS = 3;
const LDV_STANDARD_YEARS = 5;
// Границы и число итераций бисекции для годового IRR.
const IRR_RATE_MIN = -0.9;
const IRR_RATE_MAX = 1.0;
const IRR_ITERATIONS = 100;

const MONTHS_PER_YEAR = 12;
const VACANCY_MIN_MONTHS = 0;
const VACANCY_MAX_MONTHS = 12;
const MIN_HORIZON_YEARS = 1;
/** Горизонт ограничен, чтобы таблица лет и потоки IRR не разрастались. */
const REALTY_MAX_YEARS = 30;
const PERCENT = 100;

/** Разумные дефолты для UI; допущения, не гарантии (аналог METALS_CHANNEL_DEFAULTS). */
export const REALTY_DEFAULTS = {
  vacancyMonthsPerYear: 1,
  annualCosts: 0,
  appreciationPercent: 5,
  rentGrowthPercent: 5,
  sellCostsPercent: 2,
  horizonYears: 5,
  rentRegime: "npd",
  holdingCategory: "standard5y", // консервативно: общий случай
  hasPurchaseDocs: true,
  altRatePercent: 0,
} as const;

/** ₽-вход: мусор/NaN/отрицательные → 0 (guard-оговорки ТЗ, без исключений). */
function sanitizeRub(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Проценты допускают отрицательные значения (убыток), но не NaN/Infinity. */
function sanitizePercent(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function sanitizeVacancy(value: number): number {
  if (!Number.isFinite(value)) return VACANCY_MIN_MONTHS;
  return Math.min(VACANCY_MAX_MONTHS, Math.max(VACANCY_MIN_MONTHS, value));
}

function sanitizeHorizon(value: number): number {
  if (!Number.isFinite(value)) return MIN_HORIZON_YEARS;
  return Math.min(REALTY_MAX_YEARS, Math.max(MIN_HORIZON_YEARS, Math.floor(value)));
}

/** Налог аренды года: НПД 4% пока год не превысил лимит; при превышении — помесячное срабатывание порога (422-ФЗ). */
function rentTaxForYear(gross: number, regime: RentTaxRegime, monthlyForYear: number): number {
  if (regime !== "npd") {
    // shortcut: НДФЛ с gross без профвычета и без шкалы 18/20/22% сверх 5 млн ₽/год
    // (applyProgressiveTax = 13/15) — для одного объекта аренда > 5 млн ₽/год редка
    // → docs/tech-debt.md
    return applyProgressiveTax(gross);
  }
  if (gross <= NPD_YEAR_LIMIT) return gross * NPD_RATE;
  if (monthlyForYear <= 0) return applyProgressiveTax(gross);
  const activeMonths = gross / monthlyForYear;
  const npdMonths = Math.min(Math.floor(activeMonths), Math.floor(NPD_YEAR_LIMIT / monthlyForYear));
  const npdGross = npdMonths * monthlyForYear;
  const ndflGross = Math.max(0, gross - npdGross);
  return npdGross * NPD_RATE + applyProgressiveTax(ndflGross);
}

function ldvYearsFor(category: HoldingCategory): number {
  return category === "exempt3y" ? LDV_EXEMPT3_YEARS : LDV_STANDARD_YEARS;
}

/** НДФЛ при продаже: ЛДВ (ст. 217.1) либо расходы/вычет 1 млн ₽ (ст. 220). */
function buildSaleTaxBlock(
  sellPrice: number,
  invested: number,
  hasPurchaseDocs: boolean,
  holdingYears: number,
  ldvYears: number,
): SaleTaxBlock {
  const isExempt = holdingYears >= ldvYears;
  if (isExempt) {
    return { isExempt: true, holdingYears, deductionApplied: 0, taxableIncome: 0, taxAmount: 0 };
  }
  const deductionApplied = hasPurchaseDocs ? 0 : REALTY_DEDUCTION;
  const base = hasPurchaseDocs
    ? Math.max(sellPrice - invested, 0)
    : Math.max(sellPrice - REALTY_DEDUCTION, 0);
  return {
    isExempt: false,
    holdingYears,
    deductionApplied,
    taxableIncome: base,
    taxAmount: applyProgressiveTax(base),
  };
}

/** NPV годовых потоков по ставке r (доля): Σ cf[k] / (1+r)^k. */
function npv(cashflows: number[], rate: number): number {
  let value = 0;
  for (let k = 0; k < cashflows.length; k++) {
    value += (cashflows[k] ?? 0) / Math.pow(1 + rate, k);
  }
  return value;
}

/** Годовой IRR бисекцией; NaN, если на [MIN; MAX] нет смены знака NPV. */
function irrPercentFrom(cashflows: number[]): number {
  let lo = IRR_RATE_MIN;
  let hi = IRR_RATE_MAX;
  if (npv(cashflows, lo) < 0 || npv(cashflows, hi) > 0) return NaN;
  for (let i = 0; i < IRR_ITERATIONS; i++) {
    const mid = (lo + hi) / 2;
    if (npv(cashflows, mid) > 0) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return ((lo + hi) / 2) * PERCENT;
}

/**
 * Оценка прибыльности вложения в недвижимость: аренда по годам, налог аренды,
 * продажа с ЛДВ/вычетом, IRR и сравнение с вкладом. Расчёт без DOM, без fetch.
 * shortcut: годовые потоки — продажа в конце года T, аренда года T получена целиком,
 * без помесячной капитализации и реинвестирования аренды → docs/tech-debt.md
 */
export function calculateRealestateInvestment(params: RealestateParams): RealestateResult {
  const purchasePrice = sanitizeRub(params.purchasePrice);
  const buyCosts = sanitizeRub(params.buyCosts);
  const monthlyRent = sanitizeRub(params.monthlyRent);
  const annualCosts = sanitizeRub(params.annualCosts);
  const vacancy = sanitizeVacancy(params.vacancyMonthsPerYear);
  const appreciation = sanitizePercent(params.appreciationPercent);
  const rentGrowth = sanitizePercent(params.rentGrowthPercent);
  const sellCostsPercent = sanitizePercent(params.sellCostsPercent);
  const altRate = sanitizePercent(params.altRatePercent);
  const rentMonths = MONTHS_PER_YEAR - vacancy;
  const holdingYears = sanitizeHorizon(params.horizonYears);
  const regime = params.rentRegime;
  const ldvYears = ldvYearsFor(params.holdingCategory);
  const invested = purchasePrice + buyCosts;

  const rentGrowthFactor = 1 + rentGrowth / PERCENT;
  const years: RentYearRow[] = [];
  const cashflows: number[] = [-invested];
  let rentNetTotal = 0;
  let rentTaxTotal = 0;
  let npdExceeded = false;
  for (let year = 1; year <= holdingYears; year++) {
    const monthlyForYear = monthlyRent * Math.pow(rentGrowthFactor, year - 1);
    const gross = monthlyForYear * rentMonths;
    const tax = rentTaxForYear(gross, regime, monthlyForYear);
    const net = gross - annualCosts - tax;
    if (regime === "npd" && gross > NPD_YEAR_LIMIT) npdExceeded = true;
    years.push({ year, gross, tax, net });
    cashflows.push(net);
    rentNetTotal += net;
    rentTaxTotal += tax;
  }

  const sellPrice = purchasePrice * Math.pow(1 + appreciation / PERCENT, holdingYears);
  const saleTax = buildSaleTaxBlock(
    sellPrice,
    invested,
    params.hasPurchaseDocs,
    holdingYears,
    ldvYears,
  );
  const saleCosts = (sellPrice * sellCostsPercent) / PERCENT;
  const saleProceeds = sellPrice - saleCosts - saleTax.taxAmount;
  cashflows[holdingYears] = (cashflows[holdingYears] ?? 0) + saleProceeds;

  const totalProfit = rentNetTotal + saleProceeds - invested;
  const irrPercent = irrPercentFrom(cashflows);
  // shortcut: альтернатива (вклад) без НДФЛ на проценты (ст. 214.2) —
  // сравнение завышает альтернативу → docs/tech-debt.md
  const altFinal = invested * Math.pow(1 + altRate / PERCENT, holdingYears);
  const altProfit = altFinal - invested;

  const grossYear1 = years[0]?.gross ?? 0;
  const netYear1 = years[0]?.net ?? 0;
  return {
    invested,
    rentGrossPerYear1: grossYear1,
    grossYieldPercent: purchasePrice > 0 ? (grossYear1 / purchasePrice) * PERCENT : 0,
    rentNetPerYear1: netYear1,
    netYieldPercent: invested > 0 ? (netYear1 / invested) * PERCENT : 0,
    rentNetTotal,
    rentTaxTotal,
    operatingTotal: annualCosts * holdingYears,
    rentRegimeUsed: npdExceeded ? "ndfl" : regime,
    years,
    sellPrice,
    saleCosts,
    saleTax,
    saleProceeds,
    totalProfit,
    irrPercent,
    altFinal,
    altProfit,
    altDelta: totalProfit - altProfit,
  };
}
