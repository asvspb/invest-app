/** Модель купона ОФЗ-ПК: face · ρ_k · d_k/365 (простая конвенция), календарь по датам
 * ISS → назад от погашения, цена выхода — постоянная дисконтная маржа. Pure functions. */

import { parseIsoDate, toIsoDate } from "./bond-dates";
import { floaterEffectiveOffsetPp, type FloaterBenchmark } from "./floater-benchmark";

// shortcut: RUONIA ≈ КС − 0,15 п.п. константой вместо ряда RUONIA → docs/tech-debt.md TD-63
export const FLOATER_RUONIA_BASIS_PP = 0.15;
export const FLOATER_DEFAULT_PERIOD_DAYS = 91;
export const FLOATER_DM_STRESS_PP = 2.0;
export const FLOATER_OFZ_SECID_PREFIX = "SU29";
export const FLOATER_PERIOD_MIN_DAYS = 85;
export const FLOATER_PERIOD_MAX_DAYS = 95;
export const FLOATER_PRICE_MIN_PCT = 50;
export const FLOATER_PRICE_MAX_PCT = 110;
const DAYS_PER_YEAR = 365;
const DAY_MS = 86_400_000;
const PERCENT = 100;
const SEAM_DEDUPE_DAYS = 3;
const MAX_SYNTHETIC_COUPONS = 3000;
const FLOATER_TYPE_MARKERS = ["плавающ", "переменн"];

export interface FloaterSpec {
  faceValue: number;
  matDate: string | null;
  periodDays: number | null;
  nextCouponDate: string | null;
  /** Даты купонов ISS (сумма может быть неизвестна), отсортированы. */
  knownCouponDates: string[];
  /** НКД ISS — уже начисленная часть текущего купона. */
  accruedKnown: number;
  /** Чистая цена покупки, % номинала. */
  pricePercent: number;
  /** Будущие купоны с известной суммой (ISS). */
  knownCoupons?: FloaterCoupon[];
  /** Бенчмарк из ISS description (RREFKEYR → KEY_RATE, RUONIA/RUONIA3M → RUONIA). */
  benchmark?: FloaterBenchmark | null;
  /** COUPON_BENCHMARK_SPREAD, п.п. (null — старое сохранение / нет description). */
  spreadPp?: number | null;
}

/** Средняя эффективная годовая опорная ставка (КС) на отрезке [fromYears, toYears], доля. */
export type RefAvg = (fromYears: number, toYears: number) => number;

export interface FloaterCoupon {
  date: string;
  /** На 1 бумагу, в валюте номинала. */
  value: number;
}

export interface FloaterPeriod {
  date: string;
  periodStartYears: number;
  periodEndYears: number;
  days: number;
}

export function isFloaterBondType(bondType: string | null): boolean {
  const bt = (bondType ?? "").toLowerCase();
  return FLOATER_TYPE_MARKERS.some((marker) => bt.includes(marker));
}

export function isModelableOfzFloater(secid: string, bondType: string | null, periodDays: number | null): boolean {
  if (!secid.startsWith(FLOATER_OFZ_SECID_PREFIX) || !isFloaterBondType(bondType)) return false;
  return periodDays !== null && Number.isFinite(periodDays)
    && periodDays >= FLOATER_PERIOD_MIN_DAYS && periodDays <= FLOATER_PERIOD_MAX_DAYS;
}

function daysBetween(fromIso: string, toIso: string): number {
  const from = parseIsoDate(fromIso);
  const to = parseIsoDate(toIso);
  return from === null || to === null ? 0 : (to - from) / DAY_MS;
}

function shiftIso(iso: string, days: number): string {
  const ms = parseIsoDate(iso);
  return ms === null ? iso : toIsoDate(ms + Math.round(days) * DAY_MS);
}

const uniqueSorted = (dates: string[]): string[] => [...new Set(dates)].sort();

function fullCouponDates(spec: FloaterSpec, buyDate: string): string[] {
  const matDate = spec.matDate;
  const matMs = matDate === null ? null : parseIsoDate(matDate);
  if (matDate === null || matMs === null || matDate <= buyDate) return [];
  const rawPeriod = spec.periodDays;
  const period = rawPeriod !== null && Number.isFinite(rawPeriod) && rawPeriod > 0 ? rawPeriod : FLOATER_DEFAULT_PERIOD_DAYS;
  let known = uniqueSorted(
    [...spec.knownCouponDates, spec.nextCouponDate ?? ""].filter((d) => d > buyDate && d < matDate),
  );
  const last = known[known.length - 1];
  if (last === undefined) {
    const out: string[] = [];
    for (let cursor = matDate; cursor > buyDate && out.length < MAX_SYNTHETIC_COUPONS; cursor = shiftIso(cursor, -period)) {
      out.push(cursor);
    }
    return out.reverse();
  }
  const gapDays = daysBetween(last, matDate);
  if (gapDays <= SEAM_DEDUPE_DAYS) known = known.slice(0, -1);
  else if (gapDays >= period) {
    const count = Math.min(MAX_SYNTHETIC_COUPONS, Math.max(1, Math.round(gapDays / period)));
    const step = gapDays / count;
    const seam = Array.from({ length: Math.min(count - 1, MAX_SYNTHETIC_COUPONS) },
      (_, idx) => shiftIso(matDate, -Math.round(step * (count - 1 - idx))));
    return [...known, ...seam, matDate];
  }
  return [...known, matDate];
}

export function buildFloaterSchedule(spec: FloaterSpec, buyDate: string, endDate: string): FloaterPeriod[] {
  const dates = fullCouponDates(spec, buyDate).filter((d) => d <= endDate);
  let start = buyDate;
  const out: FloaterPeriod[] = [];
  for (const date of dates) {
    out.push({
      date,
      periodStartYears: daysBetween(buyDate, start) / DAYS_PER_YEAR,
      periodEndYears: daysBetween(buyDate, date) / DAYS_PER_YEAR,
      days: daysBetween(start, date),
    });
    start = date;
  }
  return out;
}

export function projectFloaterCoupons(
  spec: FloaterSpec,
  buyDate: string,
  endDate: string,
  refAvg: RefAvg,
  basisPp: number = FLOATER_RUONIA_BASIS_PP,
): FloaterCoupon[] {
  if (!(spec.faceValue > 0)) return [];
  const known = new Map((spec.knownCoupons ?? []).map((c) => [c.date, c.value]));
  const offsetPp = floaterEffectiveOffsetPp(spec.benchmark, spec.spreadPp, basisPp);
  return buildFloaterSchedule(spec, buyDate, endDate).map((period, idx) => {
    const fact = known.get(period.date);
    if (fact !== undefined && fact > 0) return { date: period.date, value: fact };
    const rho = Math.max(0, refAvg(period.periodStartYears, period.periodEndYears) + offsetPp / PERCENT);
    const modelPart = spec.faceValue * rho * (period.days / DAYS_PER_YEAR);
    const accrued = idx === 0 ? Math.max(0, spec.accruedKnown) : 0;
    return { date: period.date, value: Number.isFinite(modelPart) ? modelPart + accrued : 0 };
  });
}

// shortcut: внутри A дисконтирование по y, а не y + DM (нет выпуклости) → docs/tech-debt.md TD-64
/** A(dates, origin, y) = Σ (d_k/365)·(1+y)^(−t_k) по купонам с датой > originDate. */
export function floaterAnnuity(couponDates: string[], originDate: string, y: number): number {
  if (!(1 + y > 0)) return 0;
  let total = 0;
  for (let i = 0; i < couponDates.length; i += 1) {
    const date = couponDates[i];
    const prev = couponDates[i - 1];
    if (date === undefined || date <= originDate) continue;
    const periodStart = prev !== undefined && prev > originDate ? prev : originDate;
    total += (daysBetween(periodStart, date) / DAYS_PER_YEAR)
      * Math.pow(1 + y, -daysBetween(originDate, date) / DAYS_PER_YEAR);
  }
  return total;
}

function clampExitPrice(pricePct: number): number {
  if (!Number.isFinite(pricePct)) return PERCENT;
  return Math.min(FLOATER_PRICE_MAX_PCT, Math.max(FLOATER_PRICE_MIN_PCT, pricePct));
}

/** НКД на дату выхода (на 1 бумагу, в валюте номинала); 0 у погашения и на купонной дате. */
export function floaterAccruedAtExit(
  spec: FloaterSpec,
  buyDate: string,
  endDate: string,
  refAvg: RefAvg,
  basisPp: number = FLOATER_RUONIA_BASIS_PP,
): number {
  if (!(spec.faceValue > 0) || spec.matDate === null || spec.matDate <= endDate || endDate <= buyDate) return 0;
  const offsetPp = floaterEffectiveOffsetPp(spec.benchmark, spec.spreadPp, basisPp);
  const dates = fullCouponDates(spec, buyDate);
  let prevDate: string | undefined;
  let nextDate: string | undefined;
  for (const date of dates) {
    if (date <= endDate) prevDate = date;
    else { nextDate = date; break; }
  }
  if (prevDate === endDate || nextDate === undefined) return 0;
  const fact = (spec.knownCoupons ?? []).find((c) => c.date === nextDate && c.value > 0)?.value;
  const tPrev = Math.max(0, daysBetween(buyDate, prevDate ?? buyDate) / DAYS_PER_YEAR);
  const tEnd = Math.max(0, daysBetween(buyDate, endDate) / DAYS_PER_YEAR);
  if (prevDate !== undefined) {
    const periodDays = daysBetween(prevDate, nextDate);
    if (fact !== undefined && periodDays > 0) return fact * (daysBetween(prevDate, endDate) / periodDays);
    const rho = Math.max(0, refAvg(tPrev, tEnd) + offsetPp / PERCENT);
    return spec.faceValue * rho * (daysBetween(prevDate, endDate) / DAYS_PER_YEAR);
  }
  const accrued = Math.max(0, spec.accruedKnown);
  const firstPeriodDays = daysBetween(buyDate, nextDate);
  if (fact !== undefined && firstPeriodDays > 0) {
    return Math.max(0, accrued + (fact - accrued) * (daysBetween(buyDate, endDate) / firstPeriodDays));
  }
  const rho = Math.max(0, refAvg(0, tEnd) + offsetPp / PERCENT);
  return accrued + spec.faceValue * rho * (daysBetween(buyDate, endDate) / DAYS_PER_YEAR);
}

export function floaterExitPricePercent(
  spec: FloaterSpec,
  buyDate: string,
  endDate: string,
  yAvg: number,
  dmStressPp: number = 0,
): number {
  const matDate = spec.matDate;
  if (matDate === null || matDate <= endDate || !(1 + yAvg > 0)) return PERCENT;
  const dates = fullCouponDates(spec, buyDate);
  const annuityAll = floaterAnnuity(dates, buyDate, yAvg);
  if (!(annuityAll > 0)) return PERCENT;
  const cleanPct = spec.pricePercent > 0 ? spec.pricePercent : PERCENT;
  const dm = (PERCENT - cleanPct) / annuityAll;
  const annuityLeft = floaterAnnuity(dates, endDate, yAvg);
  if (!(annuityLeft > 0)) return PERCENT;
  return clampExitPrice(PERCENT - (dm + dmStressPp) * annuityLeft);
}
