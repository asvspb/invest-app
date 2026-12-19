/**
 * @fileoverview ОФЗ-ПК (флоатер) в «Сценариях ИИС-3»: купон = простая RUONIA ≈ КС сценария − базис,
 * реинвест купонов и номинала по плоской КС, выход после горизонта — по дисконтной марже.
 * Pure functions, no DOM. Рост/даты дублируют engine, чтобы не создавать циклический импорт.
 */

import { parseIsoDate } from "./bond-dates";
import { computeAccruedNkdAtDate } from "./bond-keyrate-apply";
import type { BondCouponItem } from "./bond-moex";
import {
  FLOATER_DM_STRESS_PP, FLOATER_RUONIA_BASIS_PP, floaterAccruedAtExit, floaterExitPricePercent,
  projectFloaterCoupons, type FloaterSpec,
} from "./floater-model";
import { floaterEffectiveOffsetPp, pickFixedFloaterKnownCoupons } from "./floater-benchmark";
import { scenarioAverageFraction, scenarioRateAtFraction } from "./advisor-iis3-forecast";
import type { Iis3Leg, Iis3Scenario } from "./advisor-iis3-types";

const DAYS_PER_YEAR = 365;
const DAY_MS = 86_400_000;
const PERCENT = 100;

/** Модель применяется только к рублёвой бумаге с известной датой погашения. */
export function isModeledFloaterLeg(leg: Iis3Leg): boolean {
  return leg.couponModel === "floating" && leg.kind === "rub_bond"
    && leg.matDate !== null && leg.faceValue > 0;
}

/** Немоделируемый флоатер: выходное тело = текущая чистая цена + расчётный НКД (без YTM). */
export function unsupportedFloaterExitPrice(
  leg: Iis3Leg, coupons: BondCouponItem[], endDate: string,
): number {
  const face = Number.isFinite(leg.faceValue) ? leg.faceValue : 0;
  const pricePct = leg.pricePercent > 0 ? leg.pricePercent : PERCENT;
  const clean = face * (pricePct / PERCENT);
  const nkd = computeAccruedNkdAtDate(coupons, endDate, leg.couponPeriodDays ?? null);
  return clean + nkd;
}

function growth(annualFraction: number, days: number): number {
  return Math.pow(1 + annualFraction, days / DAYS_PER_YEAR);
}

function daysBetween(fromIso: string, toIso: string): number {
  const from = parseIsoDate(fromIso);
  const to = parseIsoDate(toIso);
  return from === null || to === null ? 0 : (to - from) / DAY_MS;
}

function toFloaterSpec(leg: Iis3Leg, pricePct: number, buyDate: string): FloaterSpec {
  const known = (leg.coupons ?? []).filter((c) => c.valueRub > 0);
  return {
    faceValue: leg.faceValue,
    matDate: leg.matDate,
    periodDays: leg.couponPeriodDays ?? null,
    nextCouponDate: leg.nextCouponDate ?? null,
    knownCouponDates: leg.couponDates && leg.couponDates.length > 0 ? leg.couponDates : known.map((c) => c.date),
    accruedKnown: Math.max(0, leg.accruedIntRub),
    pricePercent: pricePct,
    knownCoupons: pickFixedFloaterKnownCoupons(
      known.map((c) => ({ date: c.date, value: c.valueRub })), buyDate, leg.nextCouponDate ?? null,
    ),
    benchmark: leg.floaterBenchmark ?? null,
    spreadPp: leg.floaterSpreadPp ?? null,
  };
}

/** Терминал позиции-флоатера, ₽: amount / dirty0 × (купоны с реинвестом + номинал или цена выхода). */
export function simulateFloaterLeg(
  leg: Iis3Leg,
  buyDate: string,
  endDate: string,
  scenario: Iis3Scenario,
  basisPp: number = FLOATER_RUONIA_BASIS_PP,
): number {
  const amount = Number.isFinite(leg.amountRub) ? leg.amountRub : 0;
  const face = Number.isFinite(leg.faceValue) ? leg.faceValue : 0;
  if (!(amount > 0) || !(face > 0)) return Math.max(0, amount);
  const pricePct = leg.pricePercent > 0 ? leg.pricePercent : PERCENT;
  const dirty0 = face * (pricePct / PERCENT) + Math.max(0, leg.accruedIntRub);
  if (dirty0 <= 0) return amount;
  const spec = toFloaterSpec(leg, pricePct, buyDate);
  const offsetPp = floaterEffectiveOffsetPp(spec.benchmark, spec.spreadPp, basisPp);
  const mat = leg.matDate ?? endDate;
  const endYears = Math.max(0, daysBetween(buyDate, endDate) / DAYS_PER_YEAR);
  const lastCouponDate = mat <= endDate ? mat : endDate;
  const refAvg = (fromYears: number, toYears: number): number =>
    scenarioAverageFraction(scenario, fromYears, toYears);
  const coupons = projectFloaterCoupons(spec, buyDate, lastCouponDate, refAvg, basisPp);
  let perBond = 0;
  for (const coupon of coupons) {
    const couponYears = Math.max(0, daysBetween(buyDate, coupon.date) / DAYS_PER_YEAR);
    const rate = scenarioAverageFraction(scenario, couponYears, endYears);
    perBond += coupon.value * growth(rate, daysBetween(coupon.date, endDate));
  }
  if (mat <= endDate) {
    const matYears = Math.max(0, daysBetween(buyDate, mat) / DAYS_PER_YEAR);
    perBond += face * growth(scenarioAverageFraction(scenario, matYears, endYears), daysBetween(mat, endDate));
  } else {
    // Шок маржи +2 п.п. — только в стресс-ветке, где кривая отвязалась вверх (выход > КС).
    const stress = scenario.isStress && scenario.exitYtmPct > scenario.cbrRatePct ? FLOATER_DM_STRESS_PP : 0;
    perBond += face * floaterExitPricePercent(
      spec, buyDate, endDate,
      Math.max(0, scenarioRateAtFraction(scenario, endYears) + offsetPp / PERCENT), stress,
    ) / PERCENT;
    perBond += floaterAccruedAtExit(spec, buyDate, endDate, refAvg, basisPp);
  }
  return (amount / dirty0) * perBond;
}
