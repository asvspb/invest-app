/**
 * @fileoverview Прогноз КС ЦБ «Текущая КС + 3 точки»: кусочно-линейная кривая,
 * точный интеграл трапеций, адаптер legacy exp-кривой и пресеты. Pure functions.
 */

import { forwardAverage, forwardRateAt } from "./portfolio-bond-mu";
import type { SandboxMacroConfig } from "./sandbox-types";

export const MIN_KEY_RATE_PERCENT = 0;
export const MAX_KEY_RATE_PERCENT = 50;
export const MIN_POINT_MONTHS = 1;
export const MAX_POINT_MONTHS = 360;
export const MONTHS_PER_YEAR = 12;
export const PERCENT_DIVISOR = 100;
export const MIN_SPAN_YEARS = 1e-6;
export const KEY_RATE_POINT_COUNT = 3;

export type KeyRatePresetId = "base" | "flat" | "tight" | "fast_cut" | "custom";
export interface KeyRateForecastPoint {
  months: number;      // смещение от старта в целых месяцах (1..360)
  ratePercent: number; // прогнозная КС ЦБ в точке, % годовых (0..50)
}
export type KeyRatePointTuple = readonly [KeyRateForecastPoint, KeyRateForecastPoint, KeyRateForecastPoint];
export type KeyRateCurve =
  | { readonly kind: "exp"; readonly spotPercent: number; readonly terminalPercent: number; readonly halfLifeYears: number }
  | { readonly kind: "points"; readonly spotPercent: number; readonly points: readonly KeyRateForecastPoint[] };
export interface KeyRateValidationResult { readonly valid: boolean; readonly errors: readonly string[]; }
export interface KeyRateSummary {
  readonly spotPercent: number; readonly averagePercent: number; readonly endPercent: number;
  readonly horizonYears: number; readonly terminalPercent: number; readonly lastPointMonths: number;
}
export const DEFAULT_KEY_RATE_POINTS: KeyRatePointTuple = [
  { months: 12, ratePercent: 12 },
  { months: 24, ratePercent: 9.5 },
  { months: 36, ratePercent: 8 },
];

export const KEY_RATE_UI_TEXT = {
  presets: {
    base: "Базовый", flat: "Плоская (текущая)", tight: "Жёсткая ДКП",
    fast_cut: "Быстрое снижение", custom: "Свой прогноз",
  },
  anchorLabel: "Текущая КС ЦБ",
  presetLabel: "Пресет траектории КС",
  pointPrefix: "Точка",
  monthsLabel: "Период (мес)",
  rateLabel: "КС (%)",
  spotLabel: "КС на старте (t=0), %",
  averageLabel: "Средняя КС за горизонт",
  endLabel: "КС на дату выхода",
  errors: {
    spot: "Стартовая КС должна быть числом от 0 до 50 %",
    count: "Нужно ровно 3 прогнозные точки",
    months: (i: number) => `Точка ${i + 1}: период — целое число месяцев от 1 до 360`,
    rate: (i: number) => `Точка ${i + 1}: ставка — число от 0 до 50 %`,
    order: "Периоды точек должны строго возрастать",
  },
} as const;

type PresetDef = { labelRu: string; points: KeyRatePointTuple | "spot" };
export const KEY_RATE_PRESETS: Record<Exclude<KeyRatePresetId, "custom">, PresetDef> = {
  base: { labelRu: KEY_RATE_UI_TEXT.presets.base, points: DEFAULT_KEY_RATE_POINTS },
  flat: { labelRu: KEY_RATE_UI_TEXT.presets.flat, points: "spot" },
  tight: { labelRu: KEY_RATE_UI_TEXT.presets.tight,
    points: [{ months: 12, ratePercent: 16 }, { months: 24, ratePercent: 14 }, { months: 36, ratePercent: 12 }] },
  fast_cut: { labelRu: KEY_RATE_UI_TEXT.presets.fast_cut,
    points: [{ months: 12, ratePercent: 10 }, { months: 24, ratePercent: 8 }, { months: 36, ratePercent: 7 }] },
};

export function clampRate(ratePercent: number): number {
  if (!Number.isFinite(ratePercent)) return MIN_KEY_RATE_PERCENT;
  return Math.min(MAX_KEY_RATE_PERCENT, Math.max(MIN_KEY_RATE_PERCENT, ratePercent));
}
export function normalizeKeyRatePoints(points: readonly KeyRateForecastPoint[]): KeyRateForecastPoint[] {
  const byMonth = new Map<number, number>();
  for (const p of points) {
    if (!p || !Number.isFinite(p.months) || p.months <= 0 || !Number.isFinite(p.ratePercent)) continue;
    const months = Math.min(MAX_POINT_MONTHS, Math.max(MIN_POINT_MONTHS, Math.round(p.months)));
    byMonth.set(months, clampRate(p.ratePercent));
  }
  return [...byMonth.entries()].sort((a, b) => a[0] - b[0])
    .map(([months, ratePercent]) => ({ months, ratePercent }));
}
export function validateKeyRateForecast(
  spotPercent: number,
  points: readonly KeyRateForecastPoint[],
): KeyRateValidationResult {
  const errors: string[] = [];
  if (!Number.isFinite(spotPercent) || spotPercent < MIN_KEY_RATE_PERCENT || spotPercent > MAX_KEY_RATE_PERCENT)
    errors.push(KEY_RATE_UI_TEXT.errors.spot);
  if (points.length !== KEY_RATE_POINT_COUNT) errors.push(KEY_RATE_UI_TEXT.errors.count);
  let prevMonths = -Infinity;
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i]!;
    if (!Number.isInteger(p.months) || p.months < MIN_POINT_MONTHS || p.months > MAX_POINT_MONTHS)
      errors.push(KEY_RATE_UI_TEXT.errors.months(i));
    const rateOk = Number.isFinite(p.ratePercent)
      && p.ratePercent >= MIN_KEY_RATE_PERCENT && p.ratePercent <= MAX_KEY_RATE_PERCENT;
    if (!rateOk) errors.push(KEY_RATE_UI_TEXT.errors.rate(i));
    if (i > 0 && p.months <= prevMonths && !errors.includes(KEY_RATE_UI_TEXT.errors.order))
      errors.push(KEY_RATE_UI_TEXT.errors.order);
    prevMonths = p.months;
  }
  return { valid: errors.length === 0, errors };
}
export function buildPresetKeyRatePoints(presetId: KeyRatePresetId, spotPercent: number): KeyRateForecastPoint[] {
  if (presetId === "custom") return DEFAULT_KEY_RATE_POINTS.map((p) => ({ ...p }));
  const def = KEY_RATE_PRESETS[presetId];
  if (def.points === "spot") {
    const rate = clampRate(spotPercent);
    return [12, 24, 36].map((months) => ({ months, ratePercent: rate }));
  }
  return def.points.map((p) => ({ ...p }));
}
interface Knot { t: number; r: number; }
function buildKnots(spotPercent: number, points: readonly KeyRateForecastPoint[]): Knot[] {
  const norm = normalizeKeyRatePoints(points);
  return [{ t: 0, r: clampRate(spotPercent) }, ...norm.map((p) => ({ t: p.months / MONTHS_PER_YEAR, r: p.ratePercent }))];
}
export function keyRateAtPercent(curve: KeyRateCurve, atYears: number): number {
  const t = Number.isFinite(atYears) ? Math.max(0, atYears) : 0;
  if (curve.kind === "exp") {
    return forwardRateAt(curve.spotPercent / PERCENT_DIVISOR, curve.terminalPercent / PERCENT_DIVISOR,
      curve.halfLifeYears, t) * PERCENT_DIVISOR;
  }
  const knots = buildKnots(curve.spotPercent, curve.points);
  if (t <= 0 || knots.length === 1) return knots[0]!.r;
  const last = knots[knots.length - 1]!;
  if (t >= last.t) return last.r;
  for (let i = 0; i < knots.length - 1; i += 1) {
    const k0 = knots[i]!;
    const k1 = knots[i + 1]!;
    if (t <= k1.t) {
      const span = k1.t - k0.t;
      return span <= 0 ? k1.r : k0.r + (k1.r - k0.r) * ((t - k0.t) / span);
    }
  }
  return last.r;
}
export function keyRateAveragePercent(curve: KeyRateCurve, fromYears: number, toYears: number): number {
  const a = Number.isFinite(fromYears) ? Math.max(0, fromYears) : 0;
  const b = Number.isFinite(toYears) ? Math.max(a, toYears) : a;
  const span = b - a;
  if (span <= MIN_SPAN_YEARS) return keyRateAtPercent(curve, b);
  if (curve.kind === "exp") {
    return forwardAverage(curve.spotPercent / PERCENT_DIVISOR, curve.terminalPercent / PERCENT_DIVISOR,
      curve.halfLifeYears, a, b) * PERCENT_DIVISOR;
  }
  const knots = buildKnots(curve.spotPercent, curve.points);
  let area = 0;
  for (let i = 0; i < knots.length - 1; i += 1) {
    const k0 = knots[i]!;
    const k1 = knots[i + 1]!;
    const segStart = Math.max(a, k0.t);
    const segEnd = Math.min(b, k1.t);
    if (segEnd > segStart) {
      const rStart = keyRateAtPercent(curve, segStart);
      const rEnd = keyRateAtPercent(curve, segEnd);
      area += 0.5 * (rStart + rEnd) * (segEnd - segStart);
    }
  }
  const last = knots[knots.length - 1]!;
  if (b > last.t) area += last.r * (b - Math.max(a, last.t));
  return area / span;
}
export function keyRateAtFraction(curve: KeyRateCurve, atYears: number): number {
  return keyRateAtPercent(curve, atYears) / PERCENT_DIVISOR;
}
export function keyRateAverageFraction(curve: KeyRateCurve, fromYears: number, toYears: number): number {
  return keyRateAveragePercent(curve, fromYears, toYears) / PERCENT_DIVISOR;
}
export function resolveSandboxKeyRateCurve(
  macro: Pick<SandboxMacroConfig, "spotKeyRatePercent" | "terminalKeyRatePercent" | "rateHalfLifeYears" | "keyRatePoints">,
): KeyRateCurve {
  if (macro.keyRatePoints && macro.keyRatePoints.length > 0) {
    return { kind: "points", spotPercent: macro.spotKeyRatePercent, points: macro.keyRatePoints };
  }
  return {
    kind: "exp", spotPercent: macro.spotKeyRatePercent,
    terminalPercent: macro.terminalKeyRatePercent, halfLifeYears: macro.rateHalfLifeYears,
  };
}
export function buildKeyRateSummary(curve: KeyRateCurve, horizonYears: number): KeyRateSummary {
  const h = Math.max(0, Number.isFinite(horizonYears) ? horizonYears : 0);
  const last = curve.kind === "points" ? normalizeKeyRatePoints(curve.points).at(-1) : undefined;
  const terminalPercent = curve.kind === "exp"
    ? curve.terminalPercent
    : (last?.ratePercent ?? clampRate(curve.spotPercent));
  const spotPercent = clampRate(curve.spotPercent);
  return {
    spotPercent, averagePercent: keyRateAveragePercent(curve, 0, h),
    endPercent: keyRateAtPercent(curve, h), horizonYears: h,
    terminalPercent, lastPointMonths: last?.months ?? 0,
  };
}
export function formatKeyRatePercentRu(value: number): string {
  const v = Number.isFinite(value) ? value : 0;
  return `${v.toFixed(2).replace(".", ",")} %`;
}
