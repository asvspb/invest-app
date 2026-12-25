/**
 * @fileoverview Реальная доходность и вменённая инфляция (breakeven) из живых
 * выпусков ОФЗ-ИН (Этап M3). Никакого RUGBINFTR — берём YIELD (% годовых, реальная
 * доходность) выпусков с доски TQOB и матчим с КБД. Чистые функции: no DOM/SQLite/fetch.
 */

import { interpolateZcyc, type ZcycPoint } from "./credit-stress";
import { daysToMaturity } from "./screener-registry";
import type { RawBondCandidate } from "./screener-types";

/** Остаточный срок ОФЗ-ИН, г.: [1; 12] (отсекаем < 1 г. — 3-месячный лаг индексации ИПЦ). */
export const LINKER_MIN_YEARS = 1.0;
export const LINKER_MAX_YEARS = 12.0;
/** Допустимая реальная доходность, % годовых; ликвидность — дневной оборот ₽. */
export const LINKER_MIN_YIELD_PCT = -10;
export const LINKER_MAX_YIELD_PCT = 25;
export const LINKER_LIQ_VOLUME_RUB = 5_000_000;
/** Целевая срочность бенчмарка (выпуск ближе всего к 5 годам). */
export const BENCHMARK_TARGET_YEARS = 5;
const DAYS_PER_YEAR = 365.25;
/** ОФЗ-ИН: тип бумаги (ISS bondType) и маска ISIN SU5200*RMFS*. */
const LINKER_TYPE_RE = /индексируемым/i;
const LINKER_ISIN_RE = /^SU52\d{3}RMFS\d$/i;

/** Один валидный выпуск ОФЗ-ИН после фильтров и матчинга с КБД. */
export interface OfzLinkerQuote {
  secid: string;
  shortName: string;
  realYieldPct: number;
  yearsToMaturity: number;
  nominalZcycPct: number | null;
  breakevenPct: number | null;
}

/** Последняя фактическая инфляция из Книги прогнозов (справка, без подгонки). */
export interface CpiContext { pct: number | null; date: string | null; source: string | null }

export interface RealYieldContext {
  /** Рынок закрыт: порог ликвидности не применяется. */
  marketClosed?: boolean;
  cpi?: CpiContext | null;
}

export interface RealYieldSnapshot {
  asOf: string;
  linkers: OfzLinkerQuote[];
  sampleCount: number;
  medianRealYieldPct: number | null;
  medianBreakevenPct: number | null;
  benchmarkSecid: string | null;
  benchmarkRealYieldPct: number | null;
  benchmarkBreakevenPct: number | null;
  actualCpiPct: number | null;
  actualCpiDate: string | null;
  cpiSource: string | null;
}

/** Точная формула Фишера: breakeven = (1+n)/(1+r) − 1, %, round2. */
export function computeFisherBreakeven(nominalPct: number, realPct: number): number | null {
  if (!Number.isFinite(nominalPct) || !Number.isFinite(realPct)) return null;
  if (realPct <= -100) return null;
  return Number((((1 + nominalPct / 100) / (1 + realPct / 100) - 1) * 100).toFixed(2));
}

/** Медиана неотсортированного списка (чётное n — среднее двух средних). */
export function medianOf(values: number[]): number | null {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  const v = sorted[mid]!;
  return sorted.length % 2 === 1 ? v : (sorted[mid - 1]! + v) / 2;
}

/**
 * Валиден ли выпуск как ОФЗ-ИН и каков его остаточный срок (г.), иначе null:
 * тип «…индексируемым…» или ISIN SU5200*RMFS*, срок [1; 12] лет, yield в (-10; 25].
 */
export function isOfzLinker(row: RawBondCandidate, asOfDate: string): number | null {
  if (!LINKER_TYPE_RE.test(row.bondType ?? "") && !LINKER_ISIN_RE.test(row.secid)) return null;
  const days = daysToMaturity(row.matDate, asOfDate);
  if (days === null) return null;
  const years = days / DAYS_PER_YEAR;
  if (years < LINKER_MIN_YEARS || years > LINKER_MAX_YEARS) return null;
  if (!Number.isFinite(row.yieldPercent) || row.yieldPercent <= LINKER_MIN_YIELD_PCT
    || row.yieldPercent > LINKER_MAX_YIELD_PCT) return null;
  return years;
}

function toLinkerQuote(row: RawBondCandidate, years: number, zcycPoints: readonly ZcycPoint[]): OfzLinkerQuote {
  // Матчинг с КБД по дюрации Маколея (1:1 с credit-stress.ts:193), fallback — срок.
  const duration = row.durationYears;
  const zcycTenor = duration !== null && Number.isFinite(duration) && duration > 0 ? duration : years;
  const nominalPct = interpolateZcyc(zcycPoints, zcycTenor)?.ytmPercent ?? null;
  return {
    secid: row.secid,
    shortName: row.shortName,
    realYieldPct: row.yieldPercent,
    yearsToMaturity: Number(years.toFixed(2)),
    nominalZcycPct: nominalPct,
    breakevenPct: nominalPct === null ? null : computeFisherBreakeven(nominalPct, row.yieldPercent),
  };
}

/** Выпуск со сроком ближе всего к 5 годам (детерминированно: при равенстве — первый). */
function pickBenchmark(quotes: readonly OfzLinkerQuote[]): OfzLinkerQuote | null {
  let best: OfzLinkerQuote | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const q of quotes) {
    const dist = Math.abs(q.yearsToMaturity - BENCHMARK_TARGET_YEARS);
    if (dist < bestDist) { best = q; bestDist = dist; }
  }
  return best;
}

/** При открытом рынке предпочитаем ликвидные выпуски (если ликвидных 0 — все валидные). */
function applyLiquidityFilter(
  valid: Array<[RawBondCandidate, number]>,
  marketClosed: boolean,
): Array<[RawBondCandidate, number]> {
  if (marketClosed) return valid;
  const liquid = valid.filter(([row]) => row.dailyVolumeRub >= LINKER_LIQ_VOLUME_RUB);
  return liquid.length > 0 ? liquid : valid;
}

/**
 * Снимок реальной доходности ОФЗ-ИН: фильтр выпусков, матчинг с КБД (Фишер),
 * медианы и бенчмарк ~5 лет. При пустой КБД медиана реальной доходности
 * считается, breakeven — честно null.
 */
export function computeRealYieldSnapshot(
  ofzRows: readonly RawBondCandidate[],
  zcycPoints: readonly ZcycPoint[],
  asOfDate: string,
  context: RealYieldContext = {},
): RealYieldSnapshot {
  const valid: Array<[RawBondCandidate, number]> = [];
  for (const row of ofzRows) {
    const years = isOfzLinker(row, asOfDate);
    if (years !== null) valid.push([row, years]);
  }
  const rows = applyLiquidityFilter(valid, context.marketClosed === true);
  const quotes = rows.map(([row, years]) => toLinkerQuote(row, years, zcycPoints));
  const benchmark = pickBenchmark(quotes);
  const cpi = context.cpi ?? null;
  return {
    asOf: asOfDate,
    linkers: quotes,
    sampleCount: quotes.length,
    medianRealYieldPct: medianOf(quotes.map((q) => q.realYieldPct)),
    medianBreakevenPct: medianOf(quotes.filter((q) => q.breakevenPct !== null).map((q) => q.breakevenPct!)),
    benchmarkSecid: benchmark?.secid ?? null,
    benchmarkRealYieldPct: benchmark?.realYieldPct ?? null,
    benchmarkBreakevenPct: benchmark?.breakevenPct ?? null,
    actualCpiPct: cpi?.pct ?? null,
    actualCpiDate: cpi?.date ?? null,
    cpiSource: cpi?.source ?? null,
  };
}
