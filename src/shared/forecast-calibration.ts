/**
 * @fileoverview Калибровка «Книги прогнозов» (Этап M5.2): рыночный ориентир КС
 * из КБД ОФЗ 1Y (market_implied) и сводка точности по источникам. Чистый модуль
 * без DOM/SQLite/HTTP.
 */

import { TERM_PREMIUM_PP } from "./implied-money-rate";
import { addDaysIso } from "./sandbox-instrument-flows";
import type { ScoredForecast } from "./types";

export const MARKET_IMPLIED_SOURCE = "market_implied";
export const MARKET_IMPLIED_AUTHOR = "cbr-zcyc:ru01y";
export const MARKET_IMPLIED_HORIZON_DAYS = 365;
export const MARKET_IMPLIED_MIN_CADENCE_DAYS = 7;
export const DIRECTION_FLAT_BAND_PP = 0.25;

export type ForecastDirection = "up" | "down" | "flat";

export interface MarketImpliedForecastInput {
  /** ISO-дата среза КБД (YYYY-MM-DD). */
  asOf: string;
  /** Доходность ОФЗ 1Y по КБД, % годовых. */
  ru01yYtmPct: number;
  /** Ключевая ставка ЦБ, % (null — нет факта). */
  keyRatePct: number | null;
  /** ISO-момент фиксации; по умолчанию — текущее время. */
  nowIso?: string;
}

/** Строка forecasts для source="market_implied" (контрактForecast, probability=null). */
export interface MarketImpliedForecastDraft {
  metric: "key_rate";
  source: typeof MARKET_IMPLIED_SOURCE;
  author: typeof MARKET_IMPLIED_AUTHOR;
  target_date: string;
  predicted_value: number;
  direction: ForecastDirection | null;
  probability: null;
  made_at: string;
  horizon_days: number;
  notes: string;
}

const MINUS_SIGN = "−";
const RU01Y_TERM_PREMIUM_PP = TERM_PREMIUM_PP[1] ?? 0.2;

function round2(value: number): number {
  const v = Math.round(value * 100) / 100;
  return Object.is(v, -0) ? 0 : v;
}

function fmtRu(value: number): string {
  return value.toFixed(2).replace("-", `${MINUS_SIGN}`).replace(".", ",");
}

function resolveDirection(diffPp: number): ForecastDirection {
  if (diffPp > DIRECTION_FLAT_BAND_PP) return "up";
  if (diffPp < -DIRECTION_FLAT_BAND_PP) return "down";
  return "flat";
}

/** Рыночный ориентир КС на +365 дней: КБД ОФЗ 1Y минус премия за срок. */
export function buildMarketImpliedForecast(input: MarketImpliedForecastInput): MarketImpliedForecastDraft {
  const predicted = round2(input.ru01yYtmPct - RU01Y_TERM_PREMIUM_PP);
  const direction = input.keyRatePct === null
    ? null
    : resolveDirection(input.ru01yYtmPct - input.keyRatePct);
  const keyRateRu = input.keyRatePct === null ? "—" : fmtRu(input.keyRatePct);
  const notes =
    `КБД ОФЗ 1Y ${fmtRu(input.ru01yYtmPct)}% − премия ${fmtRu(RU01Y_TERM_PREMIUM_PP)} п.п.`
    + ` = ${fmtRu(predicted)}% (КС на ${input.asOf}: ${keyRateRu}%)`;
  const madeAt = input.nowIso ?? new Date().toISOString();
  return {
    metric: "key_rate",
    source: MARKET_IMPLIED_SOURCE,
    author: MARKET_IMPLIED_AUTHOR,
    target_date: addDaysIso(input.asOf, MARKET_IMPLIED_HORIZON_DAYS),
    predicted_value: predicted,
    direction,
    probability: null,
    made_at: madeAt,
    horizon_days: MARKET_IMPLIED_HORIZON_DAYS,
    notes,
  };
}

const MS_PER_DAY = 86_400_000;

function isoDaysBetween(laterIso: string, earlierIso: string): number {
  return Math.floor((Date.parse(laterIso) - Date.parse(earlierIso)) / MS_PER_DAY);
}

/**
 * Идемпотентность еженедельного среза: false, если с последнего среза прошло
 * < 7 календарных дней ИЛИ target_date уже записан (защита от ежечасного startSnapshots).
 */
export function shouldCreateMarketImpliedSnapshot(
  lastMadeAtIso: string | null,
  nowIso: string,
  existingTargetDates: readonly string[],
  targetDate: string,
): boolean {
  if (existingTargetDates.includes(targetDate)) return false;
  if (lastMadeAtIso === null) return true;
  return isoDaysBetween(nowIso, lastMadeAtIso) >= MARKET_IMPLIED_MIN_CADENCE_DAYS;
}

export interface SourceScoreSummary {
  source: string;
  totalCount: number;
  evaluatedCount: number;
  /** Средняя |ошибка| по оценённым; null при 0 оценённых. */
  mae: number | null;
  /** Среднее знаковое отклонение (actual − predicted); null при 0 оценённых. */
  meanBias: number | null;
  /** Доля попаданий направления, %; null при 0 направленных. */
  directionHitPct: number | null;
  directionSample: number;
  /** Средний Brier по оценённым; null при 0 выборке Brier. */
  avgBrier: number | null;
  brierSample: number;
}

const SUMMARY_DECIMALS = 4;

function meanOf(values: readonly number[]): number {
  const sum = values.reduce((acc, v) => acc + v, 0);
  return Math.round((sum / values.length) * 10 ** SUMMARY_DECIMALS) / 10 ** SUMMARY_DECIMALS;
}

/** Сводка точности по источникам: evaluatedCount DESC → mae ASC (null в конце) → source ASC. */
export function summarizeScoresBySource(scored: readonly ScoredForecast[]): SourceScoreSummary[] {
  const bySource = new Map<string, ScoredForecast[]>();
  for (const row of scored) {
    const list = bySource.get(row.forecast.source) ?? [];
    list.push(row);
    bySource.set(row.forecast.source, list);
  }
  const summaries: SourceScoreSummary[] = [];
  for (const [source, rows] of bySource) {
    // absError в scoreForecast ЗНАКОВЫЙ (actual − predicted): MAE — среднее модулей,
    // meanBias — среднее знаковое. Путать нельзя (P0-1 ревью).
    const errors = rows
      .filter((r) => r.score.absError !== null)
      .map((r) => ({ signed: r.score.absError as number }));
    const directions = rows.filter((r) => r.score.directionHit !== null);
    const briers = rows.filter((r) => r.score.brier !== null).map((r) => r.score.brier as number);
    summaries.push({
      source,
      totalCount: rows.length,
      evaluatedCount: errors.length,
      mae: errors.length > 0 ? meanOf(errors.map((e) => Math.abs(e.signed))) : null,
      meanBias: errors.length > 0 ? meanOf(errors.map((e) => e.signed)) : null,
      directionHitPct: directions.length > 0
        ? Math.round((directions.filter((r) => r.score.directionHit === true).length / directions.length) * 100)
        : null,
      directionSample: directions.length,
      avgBrier: briers.length > 0 ? meanOf(briers) : null,
      brierSample: briers.length,
    });
  }
  return summaries.sort((a, b) => {
    if (b.evaluatedCount !== a.evaluatedCount) return b.evaluatedCount - a.evaluatedCount;
    if (a.mae === null && b.mae === null) return a.source.localeCompare(b.source);
    if (a.mae === null) return 1;
    if (b.mae === null) return -1;
    if (a.mae !== b.mae) return a.mae - b.mae;
    return a.source.localeCompare(b.source);
  });
}
