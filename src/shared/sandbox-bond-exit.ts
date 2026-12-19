/**
 * @fileoverview Оценка облигации, живущей дольше горизонта: exit-цена по YTM и FX-множитель.
 * Pure functions: no fetch, no DOM, no Date.now().
 */

import { priceBondByYield } from "./bond-xirr";
import { keyRateAtFraction, resolveSandboxKeyRateCurve } from "./key-rate-curve";
import { fxMultiplierAt, goldRubMultiplierAt } from "./sandbox-macro";
import type { SandboxMacroConfig, SandboxSecuritySpec } from "./sandbox-types";
import type { BondCouponItem } from "./types";

export function fxAtYears(spec: SandboxSecuritySpec, macro: SandboxMacroConfig, tYears: number): number {
  if (spec.currency === "RUB") return 1;
  if (spec.currency === "GLD") return spec.fxToRub * goldRubMultiplierAt(macro, tYears);
  return spec.fxToRub * fxMultiplierAt(macro, tYears);
}

export function priceLongBondAtEnd(
  spec: SandboxSecuritySpec,
  remainingFace: number,
  endDate: string,
  horizonYears: number,
  macro: SandboxMacroConfig,
): number {
  let exitPriceNative = spec.fxToRub > 0 ? spec.cleanPriceRub / spec.fxToRub : spec.cleanPriceRub;
  if (spec.matDate !== null && remainingFace > 0 && spec.couponsNative.length > 0) {
    const futureCoupons: BondCouponItem[] = spec.couponsNative
      .filter((c) => c.date > endDate && c.value > 0)
      .map((c) => ({ date: c.date, valueRub: c.value }));
    const rateCurve = resolveSandboxKeyRateCurve(macro);
    const spotKey = macro.spotKeyRatePercent / 100;
    // shortcut: TD-66 — параллельный сдвиг YTM сохраняет спред к КС, при инверсии возможен перекос → docs/tech-debt.md
    const shiftPct = spec.currency === "RUB"
      ? (keyRateAtFraction(rateCurve, horizonYears) - spotKey) * 100
      : 0;
    const baseYtm = spec.ytmPercent ?? (spec.currency === "RUB" ? 14 : 7);
    const exitYtm = Math.max(0.5, baseYtm + shiftPct);
    // shortcut: TD-67 — remainingFace дисконтируется одной суммой на matDate, будущие амортизации не разбиваются → docs/tech-debt.md
    exitPriceNative = priceBondByYield(futureCoupons, remainingFace, endDate, exitYtm, spec.matDate);
  }
  return exitPriceNative * fxAtYears(spec, macro, horizonYears);
}
