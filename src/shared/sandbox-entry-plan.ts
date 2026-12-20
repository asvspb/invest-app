/**
 * @fileoverview Чистое ядро поэтапного входа (Staged Entry) по кривой КС:
 * классификация кандидатов, поиск пика кривой, генерация траншей и цена входа.
 * Pure functions: no fetch, no DOM, no Date.now().
 */

import { parseIsoDate } from "./bond-dates";
import { keyRateAtPercent, normalizeKeyRatePoints, type KeyRateCurve } from "./key-rate-curve";
import { priceFixedRubBondAtDate, type FixedRubBondPrice } from "./sandbox-bond-exit";
import type {
  SandboxEntryMode,
  SandboxEntryTranche,
  SandboxMacroConfig,
  SandboxSecuritySpec,
} from "./sandbox-types";

export const STAGED_MIN_MATURITY_YEARS = 2;
export const MAX_ENTRY_MONTHS = 36;
export const MIN_TRANCHE_HOLD_MONTHS = 3;
export const PEAK_MIN_TRIGGER_PP = 0.5;
export const DEFAULT_BUFFER_TER = 0.0029;
export const SPLIT_FALLBACK_MONTHS = 12;
export const EXP_SCAN_STEP_MONTHS = 6;
export const BALANCED_3_SHARES = [1 / 3, 1 / 3, 1 / 3] as const;
export const PEAK_3_SHARES = [0.25, 0.35, 0.40] as const;
export const BALANCED_2_SHARES = [0.5, 0.5] as const;
export const PEAK_2_SHARES = [0.4, 0.6] as const;
export const DCA_4Q_MONTHS = [0, 3, 6, 9] as const;

const DAY_MS = 86_400_000;
const DAYS_PER_YEAR = 365;

function daysBetween(startIso: string, endIso: string): number {
  const start = parseIsoDate(startIso);
  const end = parseIsoDate(endIso);
  return start === null || end === null ? 0 : Math.max(0, (end - start) / DAY_MS);
}

export function isStagedEntryCandidate(spec: SandboxSecuritySpec, asOfDate: string): boolean {
  const isFixedBond = spec.kind === "ofz" || spec.kind === "corp_bond";
  if (!isFixedBond) return false;
  if (spec.couponModel === "floating" || spec.couponModel === "floating_unsupported") return false;
  if (spec.currency !== "RUB") return false;
  if (spec.matDate === null || spec.couponsNative.length === 0) return false;
  return daysBetween(asOfDate, spec.matDate) / DAYS_PER_YEAR > STAGED_MIN_MATURITY_YEARS;
}

export interface KeyRatePeak {
  peakMonths: number;
  peakRatePercent: number;
  deltaPeakPp: number;
}

export function findKeyRatePeak(curve: KeyRateCurve, horizonYears: number): KeyRatePeak {
  const maxMonths = Math.min(
    MAX_ENTRY_MONTHS,
    Math.max(0, Math.floor(horizonYears * 12) - MIN_TRANCHE_HOLD_MONTHS),
  );
  const candidates: number[] = [0];
  if (curve.kind === "points") {
    const norm = normalizeKeyRatePoints(curve.points);
    for (const p of norm) {
      if (p.months > 0 && p.months <= maxMonths) candidates.push(p.months);
    }
    const lastMonth = norm.length > 0 ? norm[norm.length - 1]!.months : 0;
    if (maxMonths >= MIN_TRANCHE_HOLD_MONTHS && maxMonths < lastMonth && !candidates.includes(maxMonths)) {
      candidates.push(maxMonths);
    }
  } else {
    for (let months = EXP_SCAN_STEP_MONTHS; months <= maxMonths; months += EXP_SCAN_STEP_MONTHS) {
      candidates.push(months);
    }
  }
  candidates.sort((a, b) => a - b);
  let peakMonths = 0;
  let peakRatePercent = keyRateAtPercent(curve, 0);
  for (const months of candidates) {
    const rate = keyRateAtPercent(curve, months / 12);
    if (rate > peakRatePercent) {
      peakRatePercent = rate;
      peakMonths = months;
    }
  }
  return {
    peakMonths,
    peakRatePercent,
    deltaPeakPp: peakRatePercent - keyRateAtPercent(curve, 0),
  };
}

export interface ResolvedEntryPlan {
  tranches: SandboxEntryTranche[];
  peakMonths: number;
  deltaPeakPp: number;
}

const sharesToTranches = (offsets: readonly number[], shares: readonly number[]): SandboxEntryTranche[] =>
  offsets.map((offsetMonths, index) => ({ offsetMonths, share: shares[index]! }));

export function resolveEntryTranches(
  mode: SandboxEntryMode,
  curve: KeyRateCurve,
  horizonYears: number,
): ResolvedEntryPlan {
  const { peakMonths, deltaPeakPp } = findKeyRatePeak(curve, horizonYears);
  const single = (): SandboxEntryTranche[] => [{ offsetMonths: 0, share: 1 }];
  if (mode === "lump_sum") return { tranches: single(), peakMonths, deltaPeakPp };
  if (mode === "auto_balanced" || mode === "auto_peak") {
    if (deltaPeakPp <= PEAK_MIN_TRIGGER_PP || peakMonths < MIN_TRANCHE_HOLD_MONTHS) {
      return { tranches: single(), peakMonths, deltaPeakPp };
    }
    const mid = Math.max(MIN_TRANCHE_HOLD_MONTHS, Math.round(peakMonths / 2));
    if (mid >= peakMonths) {
      const shares = mode === "auto_peak" ? PEAK_2_SHARES : BALANCED_2_SHARES;
      return { tranches: sharesToTranches([0, peakMonths], shares), peakMonths, deltaPeakPp };
    }
    const shares = mode === "auto_peak" ? PEAK_3_SHARES : BALANCED_3_SHARES;
    return { tranches: sharesToTranches([0, mid, peakMonths], shares), peakMonths, deltaPeakPp };
  }
  if (mode === "split_50_50") {
    const maxAllowed = Math.max(0, Math.floor(horizonYears * 12) - MIN_TRANCHE_HOLD_MONTHS);
    if (maxAllowed < MIN_TRANCHE_HOLD_MONTHS) return { tranches: single(), peakMonths, deltaPeakPp };
    const target = deltaPeakPp > PEAK_MIN_TRIGGER_PP && peakMonths >= MIN_TRANCHE_HOLD_MONTHS
      ? peakMonths
      : Math.min(SPLIT_FALLBACK_MONTHS, maxAllowed);
    return {
      tranches: [{ offsetMonths: 0, share: 0.5 }, { offsetMonths: target, share: 0.5 }],
      peakMonths,
      deltaPeakPp,
    };
  }
  const horizonMonths = horizonYears * 12;
  let months = DCA_4Q_MONTHS.filter((m) => m < horizonMonths);
  if (months.length === 0) months = [0];
  const share = 1 / months.length;
  return {
    tranches: months.map((offsetMonths) => ({ offsetMonths, share })),
    peakMonths,
    deltaPeakPp,
  };
}

export function priceStagedEntryBond(
  spec: SandboxSecuritySpec,
  remainingFace: number,
  entryDate: string,
  tYears: number,
  macro: SandboxMacroConfig,
): FixedRubBondPrice {
  return priceFixedRubBondAtDate(spec, remainingFace, entryDate, tYears, macro);
}
