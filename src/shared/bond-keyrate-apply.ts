/**
 * @fileoverview Применение прогноза КС ЦБ в Калькуляторе облигаций (ТЗ Этап 2):
 * расчётные купоны флоатера по кривой КС (правила TD-60) и оценка досрочной
 * продажи ОФЗ-ПД (точечная ставка + спред, не средняя). Pure functions.
 */

import { parseIsoDate } from "./bond-dates";
import type { BondCouponItem } from "./types";
import { priceBondByYield } from "./bond-xirr";
import type { EstimatedScheduleResult } from "./bond-schedule";
import {
  clampRate, keyRateAtPercent, keyRateAveragePercent, type KeyRateCurve,
} from "./key-rate-curve";

const DAY_MS = 86_400_000;
const DAYS_PER_YEAR = 365;
const PERCENT_DIVISOR = 100;
const KOPECK_FACTOR = 100;
const MAX_SCHEDULE_PAYMENTS = 240;
const MONTHS_PER_YEAR = 12;

export interface FloaterCouponsByCurveParams {
  baseCoupons: BondCouponItem[];
  buyDate: string;
  sellDate: string;
  faceValue: number;
  couponsPerYear: number;
  couponPeriodDays: number | null;
  nextCouponDate: string | null;
  nextCouponValue: number | null;
  curve: KeyRateCurve;
  /** Спред флоатера к КС, п.п. */
  spreadPp: number;
}

export interface KeyRateFloaterSchedule extends EstimatedScheduleResult {
  /** Средняя расчётная купонная ставка (взвешенная по дням), % годовых. */
  averageRatePercent: number;
}

export interface EarlySaleByCurveParams {
  curve: KeyRateCurve;
  buyDate: string;
  sellDate: string;
  matDate: string;
  faceValue: number;
  coupons: BondCouponItem[];
  /** Спред доходности выхода к КС на дату продажи, п.п. */
  exitSpreadPp: number;
  couponPeriodDays?: number | null;
}

export interface EarlySaleEstimate {
  /** Точечная КС на дату продажи, % годовых. */
  exitKeyRatePercent: number;
  /** Доходность выхода = КС(T_exit) + спред, % годовых. */
  exitYtmPercent: number;
  /** Полная (грязная) цена одной бумаги на дату продажи, ₽. */
  dirtyPriceRub: number;
  /** Расчётный НКД на дату продажи, ₽. */
  sellNkdRub: number;
  /** Чистая цена, ₽. */
  cleanPriceRub: number;
  /** Чистая цена, % номинала. */
  cleanPricePercent: number;
}

function roundKopecks(value: number): number {
  return Math.round((Math.round(value * 1000) / 1000) * KOPECK_FACTOR) / KOPECK_FACTOR;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Шаг купонной даты: точный период ISS (91 дн. у ОФЗ-ПК) или календарный 12/n мес. */
function shiftCouponDate(ms: number, periodDays: number | null, couponsPerYear: number, dir: 1 | -1): number {
  if (periodDays !== null && Number.isInteger(periodDays) && periodDays > 0) {
    return ms + dir * periodDays * DAY_MS;
  }
  const start = new Date(ms);
  const stepMonths = couponsPerYear > 0 ? MONTHS_PER_YEAR / couponsPerYear : MONTHS_PER_YEAR;
  let year = start.getUTCFullYear();
  let month = start.getUTCMonth() + dir * stepMonths;
  if (month < 0) { year -= 1; month += MONTHS_PER_YEAR; }
  if (month >= MONTHS_PER_YEAR) { year += 1; month -= MONTHS_PER_YEAR; }
  const day = start.getUTCDate();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(year, month, Math.min(day, lastDay));
}

/**
 * Расчётные купоны флоатера по кривой КС: фактические купоны (вкл. NEXTCOUPON
 * с известной суммой) сохраняются, расчётные достраиваются по правилам TD-60.
 * Ставка купона = интегральная средняя КС на периоде начисления + спред.
 */
export function generateFloaterCouponsByCurve(params: FloaterCouponsByCurveParams): KeyRateFloaterSchedule {
  const buyMs = parseIsoDate(params.buyDate);
  const sellMs = parseIsoDate(params.sellDate);
  const valid = buyMs !== null && sellMs !== null && sellMs > buyMs
    && params.faceValue > 0 && params.couponsPerYear > 0;
  const preserved = params.baseCoupons.filter((c) => c.valueRub > 0);
  if (!valid) return { coupons: preserved, estimatedCount: 0, preservedFutureCount: 0, averageRatePercent: 0 };

  const nextIso = params.nextCouponDate ?? null;
  const nextAnchorMs = nextIso !== null ? parseIsoDate(nextIso) : null;
  if (nextIso !== null && nextAnchorMs !== null && nextAnchorMs > buyMs && nextAnchorMs <= sellMs
    && params.nextCouponValue != null && params.nextCouponValue > 0
    && !preserved.some((c) => c.date === nextIso)) {
    preserved.push({ date: nextIso, valueRub: params.nextCouponValue });
  }
  preserved.sort((a, b) => a.date.localeCompare(b.date));

  const futurePreserved = preserved.filter((c) => (parseIsoDate(c.date) ?? 0) > buyMs);
  const existingDates = new Set(preserved.map((c) => c.date));
  const periodStep = params.couponPeriodDays !== null
    && Number.isInteger(params.couponPeriodDays) && params.couponPeriodDays > 0
    ? params.couponPeriodDays : null;

  const anchorInside = nextAnchorMs !== null && nextAnchorMs > buyMs && nextAnchorMs <= sellMs;
  let nextDateMs: number;
  let prevMs = buyMs;
  if (futurePreserved.length > 0) {
    const lastFutureMs = parseIsoDate(futurePreserved.at(-1)!.date) ?? buyMs;
    nextDateMs = shiftCouponDate(lastFutureMs, periodStep, params.couponsPerYear, 1);
    prevMs = lastFutureMs;
  } else if (anchorInside) {
    nextDateMs = nextAnchorMs;
    prevMs = shiftCouponDate(nextAnchorMs, periodStep, params.couponsPerYear, -1);
  } else {
    nextDateMs = shiftCouponDate(buyMs, periodStep, params.couponsPerYear, 1);
  }

  const yearsAt = (ms: number): number => Math.max(0, (ms - buyMs) / (DAYS_PER_YEAR * DAY_MS));
  const estimated: BondCouponItem[] = [];
  let weightedRateSum = 0;
  let weightedDaysSum = 0;
  for (let i = 0; i < MAX_SCHEDULE_PAYMENTS && nextDateMs <= sellMs; i += 1) {
    const iso = new Date(nextDateMs).toISOString().slice(0, 10);
    if (!existingDates.has(iso)) {
      const avgRatePct = Math.max(0,
        keyRateAveragePercent(params.curve, yearsAt(prevMs), yearsAt(nextDateMs)) + params.spreadPp);
      const days = (nextDateMs - prevMs) / DAY_MS;
      estimated.push({ date: iso, valueRub: roundKopecks(params.faceValue * (avgRatePct / PERCENT_DIVISOR) * (days / DAYS_PER_YEAR)) });
      weightedDaysSum += days;
      weightedRateSum += avgRatePct * days;
    }
    prevMs = nextDateMs;
    nextDateMs = shiftCouponDate(nextDateMs, periodStep, params.couponsPerYear, 1);
  }

  const averageRatePercent = weightedDaysSum > 0 ? weightedRateSum / weightedDaysSum : 0;

  return {
    coupons: [...preserved, ...estimated].sort((a, b) => a.date.localeCompare(b.date)),
    estimatedCount: estimated.length,
    preservedFutureCount: futurePreserved.length,
    averageRatePercent: clampRate(averageRatePercent),
  };
}

/** Все купоны с положительной суммой, отсортированные по дате. */
function positiveCoupons(coupons: BondCouponItem[]): Array<{ date: string; ms: number; valueRub: number }> {
  return coupons
    .filter((c) => c.valueRub > 0)
    .map((c) => ({ date: c.date, ms: parseIsoDate(c.date), valueRub: c.valueRub }))
    .filter((c): c is { date: string; ms: number; valueRub: number } => c.ms !== null)
    .sort((a, b) => a.ms - b.ms);
}

/**
 * Расчётный НКД на дату: линейная интерполяция между предыдущей и следующей
 * купонными датами; без предыдущей — откат на couponPeriodDays; иначе 0.
 */
export function computeAccruedNkdAtDate(
  coupons: BondCouponItem[], atDate: string, couponPeriodDays: number | null,
): number {
  const atMs = parseIsoDate(atDate);
  if (atMs === null) return 0;
  const sorted = positiveCoupons(coupons);
  const cNext = sorted.find((c) => c.ms > atMs);
  if (cNext === undefined) return 0;
  const cPrev = [...sorted].reverse().find((c) => c.ms <= atMs);
  const prevMs = cPrev !== undefined
    ? cPrev.ms
    : (couponPeriodDays !== null && Number.isInteger(couponPeriodDays) && couponPeriodDays > 0
      ? cNext.ms - couponPeriodDays * DAY_MS : null);
  if (prevMs === null || prevMs >= cNext.ms) return 0;
  return roundKopecks(cNext.valueRub * ((atMs - prevMs) / (cNext.ms - prevMs)));
}

/**
 * Оценка досрочной продажи ОФЗ-ПД по кривой КС: exitYtm = r(T_exit) + спред
 * (точечная ставка, НЕ средняя), dirty через priceBondByYield, НКД расчётный.
 */
export function estimateEarlySaleByCurve(params: EarlySaleByCurveParams): EarlySaleEstimate | null {
  const buyMs = parseIsoDate(params.buyDate);
  const sellMs = parseIsoDate(params.sellDate);
  const matMs = parseIsoDate(params.matDate);
  if (buyMs === null || sellMs === null || matMs === null) return null;
  if (sellMs <= buyMs || sellMs >= matMs || !(params.faceValue > 0)) return null;

  const tExitYears = (sellMs - buyMs) / (DAYS_PER_YEAR * DAY_MS);
  const exitKeyRatePercent = clampRate(keyRateAtPercent(params.curve, tExitYears));
  const spread = Number.isFinite(params.exitSpreadPp) ? params.exitSpreadPp : 0;
  const exitYtmPercent = clampRate(exitKeyRatePercent + spread);

  const future = params.coupons.filter(
    (c) => c.date > params.sellDate && c.date <= params.matDate && c.valueRub > 0,
  );
  const dirtyPriceRub = priceBondByYield(future, params.faceValue, params.sellDate, exitYtmPercent, params.matDate);
  const sellNkdRub = computeAccruedNkdAtDate(params.coupons, params.sellDate, params.couponPeriodDays ?? null);
  const cleanPriceRub = Math.max(0, dirtyPriceRub - sellNkdRub);
  return {
    exitKeyRatePercent, exitYtmPercent,
    dirtyPriceRub: round2(dirtyPriceRub),
    sellNkdRub,
    cleanPriceRub: round2(cleanPriceRub),
    cleanPricePercent: round2((cleanPriceRub / params.faceValue) * PERCENT_DIVISOR),
  };
}
