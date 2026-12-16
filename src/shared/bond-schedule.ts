/**
 * @fileoverview Regular coupon schedule generation + TD-60: разрешение генерации
 * для флоатеров/свежих размещений, расчётные купоны и тексты UI. Чистые функции,
 * без DOM; расчётные величины — константы вверху (§6.4). ТЗ: docs/ai/spec-td60-bond-floater-coupons.md.
 */

import type { BondCouponItem } from "./types";
import type { BondIssDetails } from "./bond-moex";
import { isIsoDate } from "./bond-dates";
import { parseIsoDate, toIsoDate } from "./bond-dates";

const PERCENT_DIVISOR = 100;
const MAX_SCHEDULE_PAYMENTS = 240;
const DAY_MS = 86_400_000;
const KOPECK_FACTOR = 100;
/** Допуск «график ISS неполон»: последние 7 дн. до продажи считаются полными (выходные). */
const SCHEDULE_END_TOLERANCE_DAYS = 7;

export const BOND_COUPON_UI_TEXT = {
  FLOATER_ESTIMATE_DISCLAIMER: "флоатер: купон расчётный, определяется КС; фактический может отличаться",
  UNKNOWN_COUPONS_HINT: "Часть будущих купонов неизвестна (флоатер) — нажмите «Сгенерировать купоны по ставке» для расчётного графика.",
  ISS_LOCKED_HINT: "Для загруженной бумаги с полным графиком используется расписание купонов MOEX ISS.",
  ISS_ESTIMATE_HINT: "В ISS нет полных будущих купонов — можно сгенерировать расчётный график по ставке выше.",
  EMPTY_NO_FUTURE_HINT: "Будущих купонов в графике нет — для флоатера можно сгенерировать расчётный график по ставке выше.",
  EMPTY_DISCOUNT_HINT: "Купонов нет — бумага дисконтная или график не загружен.",
  OVERWRITE_SAME_PROMPT: "График купонов изменён вручную или сгенерирован. Перезаписать его данными MOEX ISS?",
  OVERWRITE_OTHER_PROMPT: "График купонов изменён. При загрузке другой бумаги текущие купоны будут сброшены.",
  OVERWRITE_CONFIRM_ALL: "Перезаписать из ISS",
  OVERWRITE_KEEP_COUPONS: "Обновить цену, оставить купоны",
  OVERWRITE_LOAD_NEW: "Загрузить новую бумагу",
  OVERWRITE_CANCEL: "Отмена",
} as const;

export interface GenerateScheduleParams {
  baseCoupons: BondCouponItem[];
  buyDate: string;
  sellDate: string;
  faceValue: number;
  couponRate: number;
  couponsPerYear: number;
  couponPeriodDays: number | null;
  nextCouponDate: string | null;
  nextCouponValue: number | null;
}

export interface EstimatedScheduleResult {
  coupons: BondCouponItem[];
  estimatedCount: number;
  preservedFutureCount: number;
}

/**
 * Генерация разрешена для ручного режима, флоатеров без будущих купонов и бумаг,
 * чей график ISS не покрывает дату продажи (допуск 7 дн.). Проверка по
 * неизменяемому loadedBond — чтобы после первой генерации можно было
 * пересчитать купоны по другой ставке КС (спека §1).
 */
export function canGenerateCoupons(
  loadedBond: Pick<BondIssDetails, "coupons" | "hasUnknownCoupons" | "nextCouponDate" | "nextCouponValue"> | null,
  buyDate: string,
  sellDate: string,
): boolean {
  if (loadedBond === null) return true;
  const buyMs = parseIsoDate(buyDate);
  const sellMs = parseIsoDate(sellDate);
  if (buyMs === null || sellMs === null || sellMs <= buyMs) return false;

  const knownFuture = loadedBond.coupons.filter(
    (c) => c.valueRub > 0 && (parseIsoDate(c.date) ?? 0) > buyMs,
  );
  const nextMs = loadedBond.nextCouponDate != null ? parseIsoDate(loadedBond.nextCouponDate) : null;
  if (
    nextMs !== null && nextMs > buyMs && nextMs <= sellMs
    && loadedBond.nextCouponValue != null && loadedBond.nextCouponValue > 0
    && !knownFuture.some((c) => c.date === loadedBond.nextCouponDate)
  ) {
    knownFuture.push({ date: loadedBond.nextCouponDate ?? "", valueRub: loadedBond.nextCouponValue ?? 0 });
  }
  if (knownFuture.length === 0) return true;

  const lastKnownMs = Math.max(...knownFuture.map((c) => parseIsoDate(c.date) ?? 0));
  if (loadedBond.hasUnknownCoupons && lastKnownMs < sellMs) return true;
  return sellMs - lastKnownMs > SCHEDULE_END_TOLERANCE_DAYS * DAY_MS;
}

/** Округление до копеек без float-хвостов: 39.0749999… → 39.08 (сначала 3 знака). */
function roundKopecks(value: number): number {
  return Math.round((Math.round(value * 1000) / 1000) * KOPECK_FACTOR) / KOPECK_FACTOR;
}

/** Шаг купонной даты: точный период ISS (91 дн. у ОФЗ-ПК) или календарный. */
function advanceCouponDate(ms: number, periodDays: number | null, couponsPerYear: number): number {
  if (periodDays !== null && Number.isInteger(periodDays) && periodDays > 0) {
    return ms + periodDays * DAY_MS;
  }
  const start = new Date(ms);
  let year = start.getUTCFullYear();
  let month = start.getUTCMonth() + 12 / couponsPerYear;
  year += Math.floor(month / 12);
  month %= 12;
  const day = start.getUTCDate();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(year, month, Math.min(day, lastDay));
}

/**
 * Расчётные купоны по ставке: фактические (вкл. NEXTCOUPON, если сумма известна)
 * сохраняются, расчётные достраиваются после последнего известного будущего купона.
 */
export function generateEstimatedCoupons(params: GenerateScheduleParams): EstimatedScheduleResult {
  const buyMs = parseIsoDate(params.buyDate);
  const sellMs = parseIsoDate(params.sellDate);
  const valid =
    buyMs !== null && sellMs !== null && sellMs > buyMs
    && params.faceValue > 0 && params.couponRate > 0 && params.couponsPerYear > 0;
  const preserved = params.baseCoupons.filter((c) => c.valueRub > 0);
  if (!valid) return { coupons: preserved, estimatedCount: 0, preservedFutureCount: 0 };

  const perPayment = roundKopecks((params.faceValue * (params.couponRate / PERCENT_DIVISOR)) / params.couponsPerYear);
  if (!(perPayment > 0)) return { coupons: preserved, estimatedCount: 0, preservedFutureCount: 0 };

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
  const period = params.couponPeriodDays;
  const periodStep = period !== null && Number.isInteger(period) && period > 0 ? period : null;

  let nextDateMs: number;
  if (futurePreserved.length > 0) {
    nextDateMs = advanceCouponDate(parseIsoDate(futurePreserved.at(-1)!.date) ?? buyMs, periodStep, params.couponsPerYear);
  } else if (nextAnchorMs !== null && nextAnchorMs > buyMs && nextAnchorMs <= sellMs) {
    nextDateMs = nextAnchorMs;
  } else {
    nextDateMs = advanceCouponDate(buyMs, periodStep, params.couponsPerYear);
  }

  const estimated: BondCouponItem[] = [];
  for (let i = 0; i < MAX_SCHEDULE_PAYMENTS && nextDateMs <= sellMs; i += 1) {
    const iso = toIsoDate(nextDateMs);
    if (!existingDates.has(iso)) estimated.push({ date: iso, valueRub: perPayment });
    nextDateMs = advanceCouponDate(nextDateMs, periodStep, params.couponsPerYear);
  }

  return {
    coupons: [...preserved, ...estimated].sort((a, b) => a.date.localeCompare(b.date)),
    estimatedCount: estimated.length,
    preservedFutureCount: futurePreserved.length,
  };
}

export interface BondWarningsInput {
  coupons: BondCouponItem[];
  buyDate: string;
  sellDate: string;
  hasAmortization: boolean;
  hasUnknownCoupons: boolean;
  offerDate: string | null;
  isStale: boolean;
  /** Загруженная бумага есть и рассчитанный график — расчётный (флоатер). */
  estimatedCouponsActive: boolean;
  /** Генерация доступна (будущих купонов не хватает), но ещё не запускалась. */
  canGenerate: boolean;
}

/** Предупреждения над результатом (бывший computed warnings, спека §2.2 buildBondWarnings). */
export function buildBondWarnings(input: BondWarningsInput): string[] {
  const list: string[] = [];
  const validDates = input.coupons.map((c) => c.date).filter(isIsoDate).sort();
  const lastCoupon = validDates[validDates.length - 1];
  if (lastCoupon !== undefined && lastCoupon < input.sellDate) {
    list.push(`График купонов заканчивается ${lastCoupon}: после этой даты выплаты неизвестны`);
  }
  if (input.estimatedCouponsActive) {
    list.push(BOND_COUPON_UI_TEXT.FLOATER_ESTIMATE_DISCLAIMER);
  } else if (input.canGenerate) {
    list.push(BOND_COUPON_UI_TEXT.UNKNOWN_COUPONS_HINT);
  }
  if (input.hasAmortization) list.push("Амортизация номинала не моделируется — расчёт приблизительный");
  if (input.hasUnknownCoupons && !input.estimatedCouponsActive) {
    list.push("Часть купонов с неизвестной суммой пропущена");
  }
  if (input.offerDate !== null && input.offerDate > input.buyDate && input.offerDate <= input.sellDate) {
    list.push(`В периоде есть оферта: ${input.offerDate}`);
  }
  if (input.isStale) list.push("Данные MOEX ISS взяты из кеша и могут быть устаревшими");
  return list;
}

/**
 * Regular coupon dates after buyDate up to sellDate (manual mode). UI convenience;
 * exact schedules come from MOEX ISS.
 */
export function generateCouponSchedule(
  faceValue: number,
  couponRate: number,
  couponsPerYear: number,
  buyDate: string,
  sellDate: string,
): BondCouponItem[] {
  const buyMs = parseIsoDate(buyDate);
  const sellMs = parseIsoDate(sellDate);
  const step = 12 / couponsPerYear;
  const perPayment = (faceValue * (couponRate / PERCENT_DIVISOR)) / couponsPerYear;
  if (buyMs === null || sellMs === null || sellMs <= buyMs || !Number.isInteger(step) || step <= 0 || !(perPayment > 0)) {
    return [];
  }
  const start = new Date(buyMs);
  let year = start.getUTCFullYear();
  let month = start.getUTCMonth();
  const day = start.getUTCDate();
  const coupons: BondCouponItem[] = [];
  for (let i = 1; i <= MAX_SCHEDULE_PAYMENTS; i += 1) {
    month += step;
    year += Math.floor(month / 12);
    month %= 12;
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const ms = Date.UTC(year, month, Math.min(day, lastDay));
    if (ms > sellMs) break;
    coupons.push({ date: toIsoDate(ms), valueRub: perPayment });
  }
  return coupons;
}
