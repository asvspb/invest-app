/**
 * @fileoverview Адаптер модели ОФЗ-ПК (floater-model) в потоки «Модельного конструктора»:
 * опорная ставка — та же кривая КС, что у реинвеста и ФДМ (интегральная средняя КС). Pure functions.
 */

import { floaterAccruedAtExit, floaterExitPricePercent, projectFloaterCoupons, type FloaterSpec } from "./floater-model";
import {
  floaterEffectiveOffsetPp, formatFloaterFormulaRu, pickFixedFloaterKnownCoupons,
} from "./floater-benchmark";
import { keyRateAtFraction, keyRateAverageFraction, resolveSandboxKeyRateCurve } from "./key-rate-curve";
import type { SandboxDatedFlowNative, SandboxMacroConfig, SandboxSecuritySpec } from "./sandbox-types";

const PERCENT = 100;
const FLOATER_TEXT = {
  modeled: "ОФЗ-ПК: купон = простая RUONIA ≈ КС − 0,15 п.п. (оценка), YTM ISS не используется.",
  // shortcut: TD-65 — ФДМ и реинвест считают КС эффективной ставкой, купон флоатера — простой
  convention: "ФДМ и реинвест в проекте считают КС эффективной ставкой — преимущество флоатера "
    + "над ФДМ завышено на ≈ 0,3–0,5 п.п. в год (TD-65).",
  notModeled: "ОФЗ-ПК: модель купона не применена (нет даты погашения или валюта ≠ RUB) — "
    + "купоны только по известным суммам ISS.",
  unsupported: "Флоатер не моделируется (бенчмарк не КС/RUONIA, валютный выпуск или амортизация) — "
    + "учтены только известные купоны ISS.",
};

/** Модель применяется только к рублёвой бумаге с известной датой погашения. */
export function isModeledFloater(spec: SandboxSecuritySpec): boolean {
  return spec.couponModel === "floating" && spec.currency === "RUB"
    && spec.matDate !== null && spec.faceValueNative > 0;
}

export function floaterWarningRu(spec: SandboxSecuritySpec): string | null {
  if (spec.couponModel === "floating_unsupported") return FLOATER_TEXT.unsupported;
  if (spec.couponModel !== "floating") return null;
  if (!isModeledFloater(spec)) return FLOATER_TEXT.notModeled;
  if (spec.floaterBenchmark == null || spec.floaterSpreadPp == null) {
    return `${FLOATER_TEXT.modeled} ${FLOATER_TEXT.convention}`;
  }
  const formula = formatFloaterFormulaRu(spec.floaterBenchmark, spec.floaterSpreadPp);
  const detail = spec.floaterBenchmark === "KEY_RATE"
    ? `купон ≈ ${formula} (оценка)`
    : `купон ≈ ${formula} (${formatFloaterFormulaRu(
      "KEY_RATE", floaterEffectiveOffsetPp(spec.floaterBenchmark, spec.floaterSpreadPp),
    )}, оценка)`;
  return `Флоатер: ${detail}, YTM ISS не используется. ${FLOATER_TEXT.convention}`;
}

function toFloaterSpec(spec: SandboxSecuritySpec, asOfDate: string): FloaterSpec | null {
  if (!isModeledFloater(spec) || !(spec.fxToRub > 0)) return null;
  const matDate = spec.matDate ?? asOfDate;
  const allDates = spec.couponDates && spec.couponDates.length > 0
    ? spec.couponDates
    : spec.couponsNative.map((c) => c.date);
  return {
    faceValue: spec.faceValueNative,
    matDate,
    periodDays: spec.couponPeriodDays ?? null,
    nextCouponDate: spec.nextCouponDate ?? null,
    knownCouponDates: allDates.filter((d) => d > asOfDate && d <= matDate),
    accruedKnown: spec.accruedIntRub / spec.fxToRub,
    pricePercent: (spec.cleanPriceRub / spec.fxToRub / spec.faceValueNative) * PERCENT,
    knownCoupons: pickFixedFloaterKnownCoupons(
      spec.couponsNative.filter((c) => c.value > 0), asOfDate, spec.nextCouponDate ?? null,
    ),
    benchmark: spec.floaterBenchmark ?? null,
    spreadPp: spec.floaterSpreadPp ?? null,
  };
}

function refAvgFor(macro: SandboxMacroConfig) {
  const rateCurve = resolveSandboxKeyRateCurve(macro);
  return (fromYears: number, toYears: number): number =>
    keyRateAverageFraction(rateCurve, fromYears, toYears);
}

/** Купоны флоатера до endDate (на 1 бумагу, в валюте номинала). */
export function floaterCouponsForSpec(
  spec: SandboxSecuritySpec,
  asOfDate: string,
  endDate: string,
  macro: SandboxMacroConfig,
): SandboxDatedFlowNative[] {
  const model = toFloaterSpec(spec, asOfDate);
  if (model === null) return [];
  return projectFloaterCoupons(model, asOfDate, endDate, refAvgFor(macro));
}

/** Грязная цена выхода флоатера на 1 бумагу: (номинал − DM·A остатка) + НКД, в валюте номинала. */
export function floaterExitPriceNative(
  spec: SandboxSecuritySpec,
  asOfDate: string,
  endDate: string,
  macro: SandboxMacroConfig,
  horizonYears: number,
): number {
  const model = toFloaterSpec(spec, asOfDate);
  if (model === null) return spec.fxToRub > 0 ? spec.cleanPriceRub / spec.fxToRub : spec.cleanPriceRub;
  const yExit = keyRateAtFraction(resolveSandboxKeyRateCurve(macro), horizonYears);
  const offsetPp = floaterEffectiveOffsetPp(model.benchmark, model.spreadPp);
  const yCoupon = Math.max(0, yExit + offsetPp / PERCENT);
  const clean = (floaterExitPricePercent(model, asOfDate, endDate, yCoupon) / PERCENT) * spec.faceValueNative;
  return clean + floaterAccruedAtExit(model, asOfDate, endDate, refAvgFor(macro));
}
