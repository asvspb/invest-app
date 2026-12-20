/**
 * @fileoverview Оценка облигации, живущей дольше горизонта: exit-цена по YTM и FX-множитель.
 * Pure functions: no fetch, no DOM, no Date.now().
 */

import { priceBondByYield } from "./bond-xirr";
import { computeAccruedNkdAtDate } from "./bond-keyrate-apply";
import { keyRateAtFraction, resolveSandboxKeyRateCurve } from "./key-rate-curve";
import { fxMultiplierAt, goldRubMultiplierAt } from "./sandbox-macro";
import type { SandboxMacroConfig, SandboxSecuritySpec } from "./sandbox-types";
import type { BondCouponItem } from "./types";

export function fxAtYears(spec: SandboxSecuritySpec, macro: SandboxMacroConfig, tYears: number): number {
  if (spec.currency === "RUB") return 1;
  if (spec.currency === "GLD") return spec.fxToRub * goldRubMultiplierAt(macro, tYears);
  return spec.fxToRub * fxMultiplierAt(macro, tYears);
}

export interface FixedRubBondPrice {
  dirtyPriceNative: number;
  ytmPercent: number;
}

/** Грязная цена рублёвой фикс-облигации на произвольную дату по параллельному сдвигу YTM от КС. */
export function priceFixedRubBondAtDate(
  spec: SandboxSecuritySpec,
  remainingFace: number,
  atDate: string,
  tYears: number,
  macro: SandboxMacroConfig,
): FixedRubBondPrice {
  const rateCurve = resolveSandboxKeyRateCurve(macro);
  const spotKey = macro.spotKeyRatePercent / 100;
  // shortcut: TD-66 — параллельный сдвиг YTM сохраняет спред к КС, при инверсии возможен перекос → docs/tech-debt.md
  const shiftPct = spec.currency === "RUB" ? (keyRateAtFraction(rateCurve, tYears) - spotKey) * 100 : 0;
  const baseYtm = spec.ytmPercent ?? (spec.currency === "RUB" ? 14 : 7);
  // shortcut: TD-68 — сдвиг YTM входа без спреда стакана/комиссии и без изменения формы КБД → docs/tech-debt.md
  const ytmPercent = Math.max(0.5, baseYtm + shiftPct);
  if (spec.matDate === null) return { dirtyPriceNative: 0, ytmPercent };
  const futureCoupons: BondCouponItem[] = spec.couponsNative
    .filter((c) => c.date > atDate && c.value > 0)
    .map((c) => ({ date: c.date, valueRub: c.value }));
  // shortcut: TD-67 — remainingFace дисконтируется одной суммой на matDate, будущие амортизации не разбиваются → docs/tech-debt.md
  const dirtyPriceNative = priceBondByYield(futureCoupons, remainingFace, atDate, ytmPercent, spec.matDate);
  return { dirtyPriceNative, ytmPercent };
}

export function priceLongBondAtEnd(
  spec: SandboxSecuritySpec,
  remainingFace: number,
  endDate: string,
  horizonYears: number,
  macro: SandboxMacroConfig,
): number {
  const baseCleanNative = spec.fxToRub > 0 ? spec.cleanPriceRub / spec.fxToRub : spec.cleanPriceRub;
  const faceScale = spec.faceValueNative > 0 ? Math.max(0, remainingFace) / spec.faceValueNative : 1;
  let exitPriceNative = baseCleanNative * faceScale;
  if (spec.couponModel === "floating_unsupported") {
    // Немоделируемый флоатер: тело на выходе — текущая чистая цена + расчётный НКД, без YTM.
    if (spec.matDate !== null && remainingFace > 0 && spec.couponsNative.length > 0) {
      const coupons: BondCouponItem[] = spec.couponsNative.map((c) => ({ date: c.date, valueRub: c.value }));
      exitPriceNative += computeAccruedNkdAtDate(coupons, endDate, spec.couponPeriodDays ?? null);
    }
    return exitPriceNative * fxAtYears(spec, macro, horizonYears);
  }
  if (spec.matDate !== null && remainingFace > 0 && spec.couponsNative.length > 0) {
    exitPriceNative = priceFixedRubBondAtDate(spec, remainingFace, endDate, horizonYears, macro).dirtyPriceNative;
  }
  return exitPriceNative * fxAtYears(spec, macro, horizonYears);
}
