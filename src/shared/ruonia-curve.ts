/**
 * @fileoverview Кривая RUONIA (ЦБ РФ) — чистый каузальный лукап для «Тестера стратегий».
 * Ставка на шаге (prevDate → currDate) берётся по prevDate (LOCF, zero look-ahead);
 * до покрытия кривой (до 2010-01-11) — 0 % годовых.
 */

export interface RuoniaPoint {
  /** YYYY-MM-DD */
  date: string;
  ratePct: number;
}

export interface RuoniaLookup {
  /** Ставка, известная на начало дня `date` (последняя опубликованная ≤ date); до покрытия — 0. */
  at(date: string): number;
  /** Первая дата кривой (null для пустой). */
  firstDate: string | null;
}

const YEAR_DAYS = 365.25;
const MS_PER_DAY = 86_400_000;
const MIN_STEP_DAYS = 1;
const MAX_STEP_DAYS = 30;

/** Каузальный LOCF-лукап по отсортированной кривой (O(log n) на запрос). */
export function buildRuoniaLookup(points: readonly RuoniaPoint[]): RuoniaLookup {
  const sorted = [...points].filter((p) => Number.isFinite(p.ratePct) && p.date).sort((a, b) => a.date.localeCompare(b.date));
  return {
    firstDate: sorted.length > 0 ? sorted[0]!.date : null,
    at(date: string): number {
      let lo = 0;
      let hi = sorted.length - 1;
      let found = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (sorted[mid]!.date <= date) {
          found = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return found >= 0 ? sorted[found]!.ratePct : 0;
    },
  };
}

/** Календарные дни между датами, зажатые в [1, 30]; null при битых датах. */
export function stepDays(prevDate: string, currDate: string): number | null {
  const raw = (Date.parse(currDate) - Date.parse(prevDate)) / MS_PER_DAY;
  if (!Number.isFinite(raw)) return null;
  return Math.min(MAX_STEP_DAYS, Math.max(MIN_STEP_DAYS, Math.round(raw)));
}

/**
 * Доходность безрисковой ставки за шаг prevDate → currDate:
 * (1 + r_prev / 100) ^ (days / 365.25) − 1, r_prev = lookup.at(prevDate).
 */
export function stepRiskFreeReturn(prevDate: string, currDate: string, lookup: RuoniaLookup): number {
  const days = stepDays(prevDate, currDate);
  if (days === null) return 0;
  const ratePct = lookup.at(prevDate);
  return Math.pow(1 + ratePct / 100, days / YEAR_DAYS) - 1;
}

/** Доля шагов окна, где ставка на prevDate уже покрыта кривой (0..100); null — нет данных. */
export function ruoniaCoveragePct(dates: readonly string[], points: readonly RuoniaPoint[]): number | null {
  if (dates.length < 2 || points.length === 0) return null;
  const firstDate = points.reduce((min, p) => (p.date < min ? p.date : min), points[0]!.date);
  let covered = 0;
  let total = 0;
  for (let i = 1; i < dates.length; i += 1) {
    total += 1;
    if ((dates[i - 1] as string) >= firstDate) covered += 1;
  }
  return total > 0 ? (covered / total) * 100 : null;
}
