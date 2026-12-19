/**
 * @fileoverview Расчётное ядро сценарного конструктора ИИС-3:
 * сетка сценариев ЦБ, купонный календарь и симуляция одной позиции
 * (rub_bond / fx_bond / gold_etf / gold_spot / fx_spot). Pure functions, no DOM.
 */

import { parseIsoDate, toIsoDate } from "./bond-dates";
import { priceBondByYield } from "./bond-xirr";
import type { BondCouponItem } from "./bond-moex";
import { isModeledFloaterLeg, simulateFloaterLeg, unsupportedFloaterExitPrice } from "./advisor-iis3-floater";
import { buildForecastScenario, scenarioAverageFraction } from "./advisor-iis3-forecast";
import type {
  Iis3Currency,
  Iis3InstrumentInput,
  Iis3Leg,
  Iis3MacroParams,
  Iis3Scenario,
  Iis3ScenarioConfig,
} from "./advisor-iis3-types";

const DAYS_PER_YEAR = 365;
const DAY_MS = 86_400_000;
const PERCENT = 100;
const MAX_SYNTHETIC_COUPONS = 3000;
const MATURITY_MATCH_DAYS = 7;
const FX_SPREAD_CLAMP_PP = 3;
const DEFAULT_FALLBACK_YTM_PERCENT = 6;

function finiteOrZero(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function rateFraction(percent: number | null | undefined): number {
  return finiteOrZero(percent) / PERCENT;
}

function growthFactor(annualFraction: number, days: number): number {
  if (!Number.isFinite(annualFraction) || !Number.isFinite(days)) return 1;
  return Math.pow(1 + annualFraction, days / DAYS_PER_YEAR);
}

function daysBetween(fromIso: string, toIso: string): number {
  const from = parseIsoDate(fromIso);
  const to = parseIsoDate(toIso);
  if (from === null || to === null) return 0;
  return (to - from) / DAY_MS;
}

function addDaysIso(iso: string, days: number): string {
  const ms = parseIsoDate(iso);
  if (ms === null) return iso;
  return toIsoDate(ms + days * DAY_MS);
}

/** Курс валюты к рублю на дату покупки (macro-параметр). */
export function fxRateFor(currency: Iis3Currency, macro: Iis3MacroParams): number {
  if (currency === "USD") return Math.max(0, macro.fxSpotUsdRub);
  if (currency === "CNY") return Math.max(0, macro.fxSpotCnyRub);
  if (currency === "EUR") return Math.max(0, macro.fxSpotEurRub);
  return 1;
}

/** Годовой CAGR валюты к рублю (доля, не %). */
export function fxCagrFor(currency: Iis3Currency, macro: Iis3MacroParams): number {
  if (currency === "USD") return rateFraction(macro.usdCagrPct);
  if (currency === "CNY") return rateFraction(macro.cnyCagrPct);
  if (currency === "EUR") return rateFraction(macro.eurCagrPct);
  return 0;
}

/** Сетка сценариев: cbrLow × спреды + cbrHigh × спреды + стресс-ветка (если включена). */
export function buildScenarioGrid(config: Iis3ScenarioConfig): Iis3Scenario[] {
  const out: Iis3Scenario[] = [];
  const bases = [
    { prefix: "low", rate: config.cbrLowPct, isLow: true },
    { prefix: "high", rate: config.cbrHighPct, isLow: false },
  ];
  for (const base of bases) {
    for (const spread of config.terminalSpreadsPp) {
      out.push({
        id: `${base.prefix}_${spread}`,
        labelRu: `ЦБ ${base.rate}% · выход ${base.rate + spread}%`,
        cbrRatePct: base.rate,
        spreadPp: spread,
        exitYtmPct: base.rate + spread,
        isStress: false,
        isLowRate: base.isLow,
      });
    }
  }
  const stress = config.stressBranch;
  if (stress.enabled) {
    out.push({
      id: stress.id,
      labelRu: stress.labelRu,
      cbrRatePct: stress.cbrRatePct,
      spreadPp: stress.exitYtmPct - stress.cbrRatePct,
      exitYtmPct: stress.exitYtmPct,
      isStress: true,
      isLowRate: false,
    });
  }
  const forecast = buildForecastScenario(config);
  if (forecast) out.push(forecast);
  return out;
}

function yearsBetween(fromIso: string, toIso: string): number {
  return daysBetween(fromIso, toIso) / DAYS_PER_YEAR;
}

/** Средняя ставка на интервале [fromYears, toYears] как доля; плоский сценарий — константа. */
function intervalRateOver(scenario: Iis3Scenario): (fromYears: number, toYears: number) => number {
  const flat = rateFraction(scenario.cbrRatePct);
  if (!scenario.forecastCurve) return () => flat;
  return (fromYears, toYears) => scenarioAverageFraction(scenario, fromYears, toYears);
}

function coversMaturity(coupons: BondCouponItem[], matDate: string): boolean {
  return coupons.some((c) => Math.abs(daysBetween(c.date, matDate)) <= MATURITY_MATCH_DAYS);
}

/**
 * Купонный календарь: точные купоны ISS, если они покрывают погашение (±7 дн.);
 * иначе синтетический шаг назад от погашения с шагом couponPeriodDays.
 * shortcut: синтетика не знает точных дат ISS (шаг 182/30 дн. совпадает с ОФЗ/CNY-выпусками,
 * но для нестандартных графиков возможен сдвиг ±1–2 дня) → docs/tech-debt.md TD-62.
 */
export function resolveCoupons(inst: Iis3InstrumentInput, buyDate: string): BondCouponItem[] {
  const matDate = inst.matDate;
  if (!matDate) return [];
  const exact = inst.coupons ?? [];
  if (exact.length > 0 && coversMaturity(exact, matDate)) {
    return exact
      .filter((c) => c.date > buyDate && c.date <= matDate && c.valueRub > 0)
      .sort((a, b) => a.date.localeCompare(b.date));
  }
  const face = finiteOrZero(inst.faceValue);
  const couponPercent = finiteOrZero(inst.couponPercent);
  const period = finiteOrZero(inst.couponPeriodDays);
  if (face <= 0 || couponPercent <= 0 || period <= 0) return [];
  const value = face * (couponPercent / PERCENT) * (period / DAYS_PER_YEAR);
  const out: BondCouponItem[] = [];
  let cursor = matDate;
  for (let step = 0; step < MAX_SYNTHETIC_COUPONS && cursor > buyDate; step += 1) {
    out.push({ date: cursor, valueRub: value });
    cursor = addDaysIso(cursor, -period);
  }
  return out.reverse();
}

function sumGrownCoupons(
  coupons: BondCouponItem[],
  buyDate: string,
  untilDate: string,
  rateOver: (fromYears: number, toYears: number) => number,
  endDate: string,
): number {
  let total = 0;
  const tEnd = yearsBetween(buyDate, endDate);
  for (const coupon of coupons) {
    if (coupon.valueRub <= 0) continue;
    if (coupon.date <= buyDate || coupon.date > untilDate) continue;
    const tCoupon = yearsBetween(buyDate, coupon.date);
    total += coupon.valueRub * growthFactor(rateOver(tCoupon, tEnd), daysBetween(coupon.date, endDate));
  }
  return total;
}

/** Рублёвая облигация: купоны и номинал реинвестируются по ЦБ; выход за горизонтом — по YTM. */
export function simulateRubBondLeg(
  leg: Iis3Leg,
  buyDate: string,
  endDate: string,
  scenario: Iis3Scenario,
): number {
  const amount = finiteOrZero(leg.amountRub);
  const face = finiteOrZero(leg.faceValue);
  if (amount <= 0 || face <= 0) return Math.max(0, amount);
  const pricePct = leg.pricePercent > 0 ? leg.pricePercent : PERCENT;
  const dirty0 = face * (pricePct / PERCENT) + Math.max(0, finiteOrZero(leg.accruedIntRub));
  if (dirty0 <= 0) return amount;
  const qty = amount / dirty0;
  const coupons = resolveCoupons(leg, buyDate);
  const rateOver = intervalRateOver(scenario);
  const tEnd = yearsBetween(buyDate, endDate);
  const mat = leg.matDate;
  let perBond = 0;
  if (mat !== null && mat <= endDate) {
    perBond += sumGrownCoupons(coupons, buyDate, mat, rateOver, endDate);
    perBond += face * growthFactor(rateOver(yearsBetween(buyDate, mat), tEnd), daysBetween(mat, endDate));
  } else {
    const effectiveMat = mat ?? endDate;
    perBond += sumGrownCoupons(coupons, buyDate, endDate, rateOver, endDate);
    perBond += leg.couponModel === "floating_unsupported" ? unsupportedFloaterExitPrice(leg, coupons, endDate)
      : priceBondByYield(coupons, face, endDate, scenario.exitYtmPct, effectiveMat);
  }
  return qty * perBond;
}

/** Количество бумаг (дробное) при покупке валютной облигации; НКД уже в рублях. */
export function calcFxBondQty(leg: Iis3Leg, macro: Iis3MacroParams): number {
  const face = finiteOrZero(leg.faceValue);
  const amount = finiteOrZero(leg.amountRub);
  const fx0 = fxRateFor(leg.currency, macro);
  if (face <= 0 || amount <= 0 || fx0 <= 0) return 0;
  const pricePct = leg.pricePercent > 0 ? leg.pricePercent : PERCENT;
  const dirty0Rub = face * (pricePct / PERCENT) * fx0 + Math.max(0, finiteOrZero(leg.accruedIntRub));
  return dirty0Rub > 0 ? amount / dirty0Rub : 0;
}

/** Валютная облигация: купоны в валюте → ₽ по курсу на дату купона, реинвест по ЦБ. */
export function simulateFxBondLeg(
  leg: Iis3Leg,
  buyDate: string,
  endDate: string,
  scenario: Iis3Scenario,
  macro: Iis3MacroParams,
): number {
  const amount = finiteOrZero(leg.amountRub);
  const face = finiteOrZero(leg.faceValue);
  const fx0 = fxRateFor(leg.currency, macro);
  if (amount <= 0 || face <= 0 || fx0 <= 0) return Math.max(0, amount);
  const qty = calcFxBondQty(leg, macro);
  if (qty <= 0) return amount;
  const coupons = resolveCoupons(leg, buyDate);
  const rateOver = intervalRateOver(scenario);
  const tEnd = yearsBetween(buyDate, endDate);
  const fxCagr = fxCagrFor(leg.currency, macro);
  const fxAt = (date: string): number => fx0 * growthFactor(fxCagr, daysBetween(buyDate, date));
  const mat = leg.matDate;
  let perBond = 0;
  if (mat !== null && mat <= endDate) {
    for (const coupon of coupons) {
      if (coupon.valueRub <= 0 || coupon.date <= buyDate || coupon.date > mat) continue;
      perBond += coupon.valueRub * fxAt(coupon.date)
        * growthFactor(rateOver(yearsBetween(buyDate, coupon.date), tEnd), daysBetween(coupon.date, endDate));
    }
    perBond += face * fxAt(mat)
      * growthFactor(rateOver(yearsBetween(buyDate, mat), tEnd), daysBetween(mat, endDate));
  } else {
    const effectiveMat = mat ?? endDate;
    for (const coupon of coupons) {
      if (coupon.valueRub <= 0 || coupon.date <= buyDate || coupon.date > endDate) continue;
      perBond += coupon.valueRub * fxAt(coupon.date)
        * growthFactor(rateOver(yearsBetween(buyDate, coupon.date), tEnd), daysBetween(coupon.date, endDate));
    }
    const baseYtm = leg.currentYtmPercent ?? leg.couponPercent ?? DEFAULT_FALLBACK_YTM_PERCENT;
    const spread = Math.min(FX_SPREAD_CLAMP_PP, Math.max(-FX_SPREAD_CLAMP_PP, finiteOrZero(scenario.spreadPp)));
    const fxExitYtm = Math.max(0, baseYtm + spread);
    perBond += priceBondByYield(coupons, face, endDate, fxExitYtm, effectiveMat) * fxAt(endDate);
  }
  return qty * perBond;
}

/** Рост-активы без облигационного контура: БПИФ золота и валютный спот. */
export function simulateGrowthAssetLeg(
  leg: Iis3Leg,
  horizonYears: number,
  macro: Iis3MacroParams,
): number {
  const amount = finiteOrZero(leg.amountRub);
  const years = Math.max(0, finiteOrZero(horizonYears));
  if (amount <= 0) return Math.max(0, amount);
  let annualFraction = 0;
  if (leg.kind === "gold_etf" || leg.kind === "gold_spot") {
    const usd = rateFraction(macro.usdCagrPct);
    const gold = rateFraction(macro.goldUsdCagrPct);
    const ter = rateFraction(leg.terPercent ?? 0);
    annualFraction = (1 + gold) * (1 + usd) - 1 - ter;
  } else if (leg.kind === "fx_spot") {
    annualFraction = fxCagrFor(leg.currency, macro);
  } else {
    return amount;
  }
  return amount * Math.pow(1 + annualFraction, years);
}

/** Диспетчер одной позиции по типу актива. */
export function simulateLeg(
  leg: Iis3Leg,
  buyDate: string,
  endDate: string,
  scenario: Iis3Scenario,
  config: Iis3ScenarioConfig,
): number {
  // ОФЗ-ПК: купон по КС, экспозиция к ставке, а не к выходной YTM.
  if (leg.kind === "rub_bond" && isModeledFloaterLeg(leg)) {
    return simulateFloaterLeg(leg, buyDate, endDate, scenario);
  }
  if (leg.kind === "rub_bond") return simulateRubBondLeg(leg, buyDate, endDate, scenario);
  if (leg.kind === "fx_bond") return simulateFxBondLeg(leg, buyDate, endDate, scenario, config.macro);
  return simulateGrowthAssetLeg(leg, config.horizonYears, config.macro);
}
