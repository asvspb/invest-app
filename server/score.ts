/**
 * @fileoverview Forecast scoring — pure functions (no req/res), callable from tests later.
 */

import type { Forecast, ForecastScore, Observation } from "../src/shared/types";

const MS_PER_DAY = 86_400_000;
const MAX_MATCH_DAYS = 7;

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / MS_PER_DAY);
}

/** Nearest observation within MAX_MATCH_DAYS of the reference date, or null. */
export function nearestObservation(
  observations: Observation[],
  refDate: string,
): Observation | null {
  let best: Observation | null = null;
  let bestGap = Infinity;
  for (const obs of observations) {
    const gap = Math.abs(daysBetween(obs.as_of_date, refDate));
    if (gap <= MAX_MATCH_DAYS && gap < bestGap) {
      best = obs;
      bestGap = gap;
    }
  }
  return best;
}

/** Score one forecast against actual and baseline values (both may be null). */
export function scoreForecast(
  forecast: Forecast,
  actual: number | null,
  baselineAtMadeAt: number | null,
): ForecastScore {
  const base: ForecastScore = {
    forecastId: forecast.id,
    metric: forecast.metric,
    targetDate: forecast.target_date,
    predictedValue: forecast.predicted_value,
    actualValue: actual,
    absError: null,
    pctError: null,
    directionHit: null,
    brier: null,
  };
  // metric='event': бинарный исход 0|1 (резолюция Polymarket). Любое другое
  // actual (в т.ч. цена золота) игнорируется — защита от ценовой подмены.
  if (forecast.metric === "event") {
    if (actual !== 0 && actual !== 1) return { ...base, actualValue: null };
    return {
      ...base, actualValue: actual, absError: null, pctError: null, directionHit: null,
      brier: forecast.probability !== null ? (forecast.probability - actual) ** 2 : null,
    };
  }

  if (actual === null) return base;

  const absError = actual - forecast.predicted_value;
  const pctError = actual === 0 ? null : (absError / actual) * 100;

  let directionHit: boolean | null = null;
  let brier: number | null = null;
  if (forecast.direction !== null && baselineAtMadeAt !== null) {
    const moved = actual - baselineAtMadeAt;
    const actualDirection = moved > 0 ? "up" : moved < 0 ? "down" : "flat";
    directionHit = actualDirection === forecast.direction;
    if (forecast.probability !== null) {
      const outcome = directionHit ? 1 : 0;
      brier = (forecast.probability - outcome) ** 2;
    }
  }

  return { ...base, absError, pctError, directionHit, brier };
}
