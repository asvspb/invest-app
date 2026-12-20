/**
 * @fileoverview Адаптивный алгоритм поэтапного входа (auto_adaptive) по произвольной кривой КС.
 * Выбирает оптимальный месяц входа m* ∈ M максимизацией терминальной стоимости 1 ₽ бюджета
 * (чистый argmax с порогом незначимости ADAPTIVE_MIN_ADVANTAGE_RATIO).
 * Pure functions: no fetch, no DOM, no Date.now().
 */

import { parseIsoDate } from "./bond-dates";
import {
  keyRateAverageFraction,
  normalizeKeyRatePoints,
  type KeyRateCurve,
} from "./key-rate-curve";
import { priceLongBondAtEnd } from "./sandbox-bond-exit";
import {
  DEFAULT_BUFFER_TER,
  MAX_ENTRY_MONTHS,
  MIN_TRANCHE_HOLD_MONTHS,
  findKeyRatePeak,
  isStagedEntryCandidate,
  priceStagedEntryBond,
  resolveEntryTranches,
  type ResolvedEntryPlan,
} from "./sandbox-entry-plan";
import type {
  SandboxAccount,
  SandboxEntryMode,
  SandboxMacroConfig,
  SandboxReinvestMode,
  SandboxSecuritySpec,
} from "./sandbox-types";

export const ADAPTIVE_MIN_ADVANTAGE_RATIO = 0.0025;
export const TARGET_ROLL_SPREAD = 0.01;
const ADAPTIVE_BASE_TAX_RATE = 0.13;
const LDV_HOLD_YEARS = 3;
const DAY_MS = 86_400_000;
const DAYS_PER_YEAR = 365;
const FINE_GRID_MONTHS = 12;
const COARSE_GRID_STEP = 2;

export interface AdaptiveEntryParams {
  spec: SandboxSecuritySpec;
  account: SandboxAccount;
  asOfDate: string;
  horizonYears: number;
  macro: SandboxMacroConfig;
  curve: KeyRateCurve;
  reinvestMode: SandboxReinvestMode;
}

export type AdaptiveReasonCode = "lump_sum_optimal" | "wait_for_optimal_entry";

export interface AdaptiveEntryPlan extends ResolvedEntryPlan {
  reasonCode: AdaptiveReasonCode;
  reasonRu: string;
  advantagePercent: number;
  chosenMonths: number[];
}

function addDaysIso(startIso: string, days: number): string {
  const start = parseIsoDate(startIso);
  if (start === null) return startIso;
  const d = new Date(start + Math.round(days) * DAY_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function daysBetweenIso(startIso: string, endIso: string): number {
  const start = parseIsoDate(startIso);
  const end = parseIsoDate(endIso);
  return start === null || end === null ? 0 : Math.max(0, (end - start) / DAY_MS);
}

function reinvestFactor(
  tEvent: number,
  horizonYears: number,
  curve: KeyRateCurve,
  reinvestMode: SandboxReinvestMode,
): number {
  const remain = Math.max(0, horizonYears - tEvent);
  if (remain <= 0 || reinvestMode === "none") return 1;
  const avg = keyRateAverageFraction(curve, tEvent, horizonYears);
  const rate = reinvestMode === "target_roll"
    ? Math.max(0, avg + TARGET_ROLL_SPREAD)
    : Math.max(0, avg - DEFAULT_BUFFER_TER);
  return Math.pow(1 + rate, remain);
}

/** Кандидатная сетка месяцев входа M (всегда включает 0). */
export function buildAdaptiveCandidateMonths(
  curve: KeyRateCurve,
  horizonYears: number,
  account: SandboxAccount,
  ldvEligible: boolean,
): number[] {
  const mMax = Math.min(
    MAX_ENTRY_MONTHS,
    Math.max(0, Math.floor(horizonYears * 12) - MIN_TRANCHE_HOLD_MONTHS),
  );
  const set = new Set<number>([0]);
  const fineEnd = Math.min(FINE_GRID_MONTHS, mMax);
  for (let m = 1; m <= fineEnd; m += 1) set.add(m);
  for (let m = FINE_GRID_MONTHS + COARSE_GRID_STEP; m <= mMax; m += COARSE_GRID_STEP) set.add(m);
  if (curve.kind === "points") {
    for (const p of normalizeKeyRatePoints(curve.points)) {
      if (p.months > 0 && p.months <= mMax) set.add(p.months);
    }
  }
  if (account === "bs" && ldvEligible && horizonYears >= LDV_HOLD_YEARS) {
    const mLdv = Math.floor((horizonYears - LDV_HOLD_YEARS) * 12);
    if (mLdv > 0 && mLdv <= mMax) set.add(mLdv);
  }
  if (mMax >= MIN_TRANCHE_HOLD_MONTHS) set.add(mMax);
  return Array.from(set).sort((a, b) => a - b);
}

function calcBsTaxDrag(
  spec: SandboxSecuritySpec,
  entryDate: string,
  endDate: string,
  horizonYears: number,
  tEntry: number,
  bufGross: number,
  bufProfit: number,
  rawCoupons: number,
  rawAmortAtPar: number,
  couponsEnd: number,
  amortEnd: number,
  exitValue: number,
): number {
  // shortcut: TD-71 — фиксированная базовая ставка НДФЛ 13% в эвристике оптимизатора
  //   без прогрессии 15–22%; точный налог считает runTaxLedger → docs/tech-debt.md
  const heldYears = spec.matDate !== null && spec.matDate <= endDate
    ? daysBetweenIso(entryDate, spec.matDate) / DAYS_PER_YEAR
    : Math.max(0, horizonYears - tEntry);
  const reinvestProfit = (couponsEnd + amortEnd) - (rawCoupons + rawAmortAtPar);
  const capitalGain = exitValue + rawAmortAtPar - bufGross;
  const ldvExempt = spec.ldvEligible && heldYears >= LDV_HOLD_YEARS && capitalGain > 0;
  const taxableCapGain = ldvExempt ? 0 : Math.max(0, capitalGain);
  return ADAPTIVE_BASE_TAX_RATE * (
    Math.max(0, bufProfit)
    + Math.max(0, rawCoupons)
    + Math.max(0, reinvestProfit)
    + taxableCapGain
  );
}

/** Терминальная стоимость 1 ₽ стартового бюджета при входе в месяц m (без округления лотов). */
export function evaluateEntryMonthValue(m: number, params: AdaptiveEntryParams): number {
  const { spec, account, asOfDate, horizonYears, macro, curve, reinvestMode } = params;
  const endDate = addDaysIso(asOfDate, Math.round(horizonYears * DAYS_PER_YEAR));
  const entryDate = m === 0 ? asOfDate : addDaysIso(asOfDate, Math.round((m / 12) * DAYS_PER_YEAR));
  const tEntry = m === 0 ? 0 : daysBetweenIso(asOfDate, entryDate) / DAYS_PER_YEAR;
  if (m > 0 && (entryDate >= endDate || (spec.matDate !== null && entryDate >= spec.matDate))) {
    return 0;
  }

  let bufGross = 1;
  let bufProfit = 0;
  let entryRemainingFace = Math.max(0, spec.faceValueNative);
  if (m > 0) {
    const rBuf = Math.max(0, keyRateAverageFraction(curve, 0, tEntry) - DEFAULT_BUFFER_TER);
    bufGross = Math.pow(1 + rBuf, tEntry);
    bufProfit = bufGross - 1;
    let amortBefore = 0;
    for (const amort of spec.amortizationsNative) {
      if (amort.date > asOfDate && amort.date <= entryDate && amort.value > 0) {
        amortBefore += amort.value;
      }
    }
    entryRemainingFace = Math.max(0, spec.faceValueNative - amortBefore);
  }

  // Единая база priceStagedEntryBond для m = 0 и m > 0: паритет цены на плоской кривой.
  const dirtyPrice = priceStagedEntryBond(spec, entryRemainingFace, entryDate, tEntry, macro).dirtyPriceNative;
  if (dirtyPrice <= 0 || !Number.isFinite(dirtyPrice)) return 0;
  const qtyPerRub = bufGross / dirtyPrice;

  let couponsEnd = 0;
  let rawCoupons = 0;
  for (const coupon of spec.couponsNative) {
    if (coupon.date > entryDate && coupon.date <= endDate && coupon.value > 0) {
      const tC = daysBetweenIso(asOfDate, coupon.date) / DAYS_PER_YEAR;
      rawCoupons += qtyPerRub * coupon.value;
      couponsEnd += qtyPerRub * coupon.value * reinvestFactor(tC, horizonYears, curve, reinvestMode);
    }
  }

  let amortEnd = 0;
  let rawAmortAtPar = 0;
  let amortizedDuring = 0;
  let hasFinalAmort = false;
  for (const amort of spec.amortizationsNative) {
    if (amort.date > entryDate && amort.date <= endDate && amort.value > 0) {
      if (spec.matDate !== null && amort.date === spec.matDate) hasFinalAmort = true;
      const tA = daysBetweenIso(asOfDate, amort.date) / DAYS_PER_YEAR;
      amortizedDuring += amort.value;
      rawAmortAtPar += qtyPerRub * amort.value;
      amortEnd += qtyPerRub * amort.value * reinvestFactor(tA, horizonYears, curve, reinvestMode);
    }
  }

  const remainingFaceEnd = Math.max(0, entryRemainingFace - amortizedDuring);
  let exitValue = 0;
  if (spec.matDate !== null && spec.matDate <= endDate) {
    if (remainingFaceEnd > 0 && !hasFinalAmort) {
      const tM = daysBetweenIso(asOfDate, spec.matDate) / DAYS_PER_YEAR;
      rawAmortAtPar += qtyPerRub * remainingFaceEnd;
      amortEnd += qtyPerRub * remainingFaceEnd * reinvestFactor(tM, horizonYears, curve, reinvestMode);
    }
  } else {
    exitValue = qtyPerRub * priceLongBondAtEnd(spec, remainingFaceEnd, endDate, horizonYears, macro);
  }

  const grossEnd = couponsEnd + amortEnd + exitValue;
  if (account !== "bs") return grossEnd;
  const taxDrag = calcBsTaxDrag(
    spec, entryDate, endDate, horizonYears, tEntry,
    bufGross, bufProfit, rawCoupons, rawAmortAtPar, couponsEnd, amortEnd, exitValue,
  );
  return grossEnd - taxDrag;
}

/** Оптимальный план входа (чистый argmax по сетке M). */
export function resolveAdaptiveEntryPlan(params: AdaptiveEntryParams): AdaptiveEntryPlan {
  const { spec, account, asOfDate, horizonYears, curve } = params;
  const { peakMonths, deltaPeakPp } = findKeyRatePeak(curve, horizonYears);
  const lumpSum = (reasonRu: string): AdaptiveEntryPlan => ({
    tranches: [{ offsetMonths: 0, share: 1 }],
    peakMonths,
    deltaPeakPp,
    reasonCode: "lump_sum_optimal",
    reasonRu,
    advantagePercent: 0,
    chosenMonths: [0],
  });

  if (!isStagedEntryCandidate(spec, asOfDate)) {
    return lumpSum("Вход сразу: бумага не относится к длинным рублёвым облигациям с фикс. купоном.");
  }

  const candidates = buildAdaptiveCandidateMonths(curve, horizonYears, account, spec.ldvEligible);
  const baseValue = evaluateEntryMonthValue(0, params);
  let bestMonth = 0;
  let bestValue = baseValue;
  for (const m of candidates) {
    if (m === 0) continue;
    const v = evaluateEntryMonthValue(m, params);
    if (v > bestValue) {
      bestValue = v;
      bestMonth = m;
    }
  }

  const advantageRatio = baseValue > 0 ? (bestValue - baseValue) / baseValue : 0;
  if (bestMonth === 0 || advantageRatio < ADAPTIVE_MIN_ADVANTAGE_RATIO) {
    return lumpSum("Оптимально войти сразу (t = 0): ожидание не даёт преимущества ≥ 0,25%.");
  }

  const advantagePercent = advantageRatio * 100;
  return {
    tranches: [{ offsetMonths: bestMonth, share: 1 }],
    peakMonths,
    deltaPeakPp,
    reasonCode: "wait_for_optimal_entry",
    reasonRu: `Оптимально подождать ${bestMonth} мес.: оценка выигрыша +${advantagePercent.toFixed(2).replace(".", ",")}% к входу сразу.`,
    advantagePercent,
    chosenMonths: [bestMonth],
  };
}

/** Единый диспетчер выбора траншей для строки портфеля (для Этапа 2 без раздувания callers). */
export function resolveRowEntryTranches(
  mode: SandboxEntryMode,
  spec: SandboxSecuritySpec,
  account: SandboxAccount,
  asOfDate: string,
  horizonYears: number,
  macro: SandboxMacroConfig,
  curve: KeyRateCurve,
  reinvestMode: SandboxReinvestMode,
): ResolvedEntryPlan | AdaptiveEntryPlan {
  if (mode === "auto_adaptive") {
    return resolveAdaptiveEntryPlan({ spec, account, asOfDate, horizonYears, macro, curve, reinvestMode });
  }
  return resolveEntryTranches(mode, curve, horizonYears);
}
