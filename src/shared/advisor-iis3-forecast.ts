/**
 * @fileoverview Опциональная ветка «Прогноз КС» в «Сценариях ИИС-3» (Этап 3):
 * столбец key_rate_forecast с траекторией 3 точек, средняя КС для реинвеста/ОФЗ-ПК
 * и точечная КС на выходе для длинных ОФЗ-ПД. Pure functions, no DOM.
 */

import {
  clampRate, DEFAULT_KEY_RATE_POINTS, KEY_RATE_POINT_COUNT, keyRateAtFraction,
  keyRateAtPercent, keyRateAverageFraction, keyRateAveragePercent, normalizeKeyRatePoints,
  type KeyRateCurve, type KeyRateForecastPoint,
} from "./key-rate-curve";
import type { Iis3ForecastBranch, Iis3Scenario, Iis3ScenarioConfig } from "./advisor-iis3-types";

export const IIS3_FORECAST_SCENARIO_ID = "key_rate_forecast";
export const IIS3_FORECAST_DEFAULT_SPOT_PERCENT = 14;
export const MIN_FORECAST_SPREAD_PP = -10;
export const MAX_FORECAST_SPREAD_PP = 20;
const DEFAULT_FORECAST_SPREAD_PP = 0;
const DEFAULT_HORIZON_YEARS = 5;
const PERCENT = 100;
const RATE_DECIMALS = 2;

export const IIS3_FORECAST_UI_TEXT = {
  toggleLabel: "Прогноз КС",
  spreadLabel: "Спред выхода, п.п.",
  spotFallback: (fallback: number): string =>
    `Текущая КС ЦБ недоступна — используется резервное значение ${fallback} %`,
} as const;

function finiteOrZero(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function clampSpread(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_FORECAST_SPREAD_PP;
  return Math.min(MAX_FORECAST_SPREAD_PP, Math.max(MIN_FORECAST_SPREAD_PP, value));
}

export function formatForecastRatePercent(value: number): string {
  const v = Number.isFinite(value) ? value : 0;
  return v.toFixed(RATE_DECIMALS).replace(".", ",");
}

export function resolveForecastSpotPercent(branch: Iis3ForecastBranch): number {
  const spot = branch.spotPercent;
  return typeof spot === "number" && Number.isFinite(spot)
    ? clampRate(spot)
    : IIS3_FORECAST_DEFAULT_SPOT_PERCENT;
}

/** Кривая 3 точек для ветки прогноза; якорь t=0 — стартовая КС ЦБ. */
export function resolveForecastCurve(branch: Iis3ForecastBranch): KeyRateCurve {
  return {
    kind: "points",
    spotPercent: resolveForecastSpotPercent(branch),
    points: normalizeKeyRatePoints(branch.points),
  };
}

/** Столбец «Прогноз КС»: ср. КС на горизонте и выход = r(H) + spread. */
export function buildForecastScenario(config: Iis3ScenarioConfig): Iis3Scenario | null {
  const branch = config.forecastBranch;
  if (!branch || branch.enabled !== true) return null;
  const curve = resolveForecastCurve(branch);
  const horizon = Math.max(0, Number.isFinite(config.horizonYears) ? config.horizonYears : DEFAULT_HORIZON_YEARS);
  const averagePercent = keyRateAveragePercent(curve, 0, horizon);
  const spreadPp = clampSpread(branch.spreadPp);
  const exitYtmPct = Math.max(0, keyRateAtPercent(curve, horizon) + spreadPp);
  return {
    id: IIS3_FORECAST_SCENARIO_ID,
    labelRu: `Прогноз КС (ср. ${formatForecastRatePercent(averagePercent)}%`
      + ` / выход ${formatForecastRatePercent(exitYtmPct)}%)`,
    cbrRatePct: averagePercent,
    spreadPp,
    exitYtmPct,
    isStress: false,
    isLowRate: false,
    forecastCurve: curve,
  };
}

/** Средняя ставка сценария на отрезке [fromYears, toYears], доля; для кривой — интеграл. */
export function scenarioAverageFraction(
  scenario: Iis3Scenario,
  fromYears: number,
  toYears: number,
): number {
  const curve = scenario.forecastCurve;
  if (curve) return keyRateAverageFraction(curve, fromYears, toYears);
  return finiteOrZero(scenario.cbrRatePct) / PERCENT;
}

/** Точечная ставка сценария на tYears, доля; для кривой — r(t), иначе плоская КС. */
export function scenarioRateAtFraction(scenario: Iis3Scenario, atYears: number): number {
  const curve = scenario.forecastCurve;
  if (curve) return keyRateAtFraction(curve, atYears);
  return finiteOrZero(scenario.cbrRatePct) / PERCENT;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function cloneDefaultPoints(): KeyRateForecastPoint[] {
  return DEFAULT_KEY_RATE_POINTS.map((point) => ({ ...point }));
}

function parsePoints(raw: unknown): KeyRateForecastPoint[] {
  if (!Array.isArray(raw)) return cloneDefaultPoints();
  const candidates: KeyRateForecastPoint[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    if (typeof item.months === "number" && typeof item.ratePercent === "number") {
      candidates.push({ months: item.months, ratePercent: item.ratePercent });
    }
  }
  const normalized = normalizeKeyRatePoints(candidates);
  return normalized.length === KEY_RATE_POINT_COUNT ? normalized : cloneDefaultPoints();
}

/** Allowlist-разбор сохранённой ветки прогноза из localStorage. */
export function parseForecastBranch(raw: unknown): Iis3ForecastBranch | undefined {
  if (!isRecord(raw)) return undefined;
  const branch: Iis3ForecastBranch = {
    enabled: raw.enabled === true,
    spreadPp: clampSpread(typeof raw.spreadPp === "number" ? raw.spreadPp : DEFAULT_FORECAST_SPREAD_PP),
    points: parsePoints(raw.points),
  };
  if (typeof raw.spotPercent === "number" && Number.isFinite(raw.spotPercent)) {
    branch.spotPercent = clampRate(raw.spotPercent);
  }
  return branch;
}
