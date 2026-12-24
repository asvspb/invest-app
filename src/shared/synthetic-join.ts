/**
 * @fileoverview Pure leg alignment for synthetic series (docs/ai/spec-synthetic-math-refinement.md §2).
 * No DOM, no SQLite. Two join modes:
 *  - exact: both legs must carry the date (market legs — no fabricated bars on MOEX holidays);
 *  - as-of: CBR legs (USDRUB.CBR) serve the last known official rate; Sat/Sun CBR quotes are
 *    NOT dropped (a Saturday quote is the official rate for Monday).
 * CRITICAL invariant: isUtcWeekday applies ONLY to the trading axis (dates of spec.legs[0]),
 * never to the as-of leg input series.
 */

import type { DailyCandle } from "./candles-aggregate";
import type { SyntheticOp, SyntheticSpec } from "./synthetic-specs";

export const AS_OF_MAX_LAG_DAYS = 14;
export const GRAMS_PER_TROY_OZ = 31.1034768;
export const SYNTHETIC_DIV_EPS = 1e-12;
const MS_PER_DAY = 86_400_000;

interface AsOfRow { date: string; ms: number; close: number }
type LegLookup =
  | { kind: "exact"; map: Map<string, number> }
  | { kind: "asOf"; rows: AsOfRow[]; cursor: number };

/** True for Mon–Fri by UTC; false for Sat/Sun and unparseable input. */
export function isUtcWeekday(isoDate: string): boolean {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(ms)) return false;
  const day = new Date(ms).getUTCDay();
  return day !== 0 && day !== 6;
}

function buildExactLeg(series: DailyCandle[] | undefined): LegLookup | null {
  if (!series || series.length === 0) return null;
  const map = new Map<string, number>();
  for (const point of series) {
    if (Number.isFinite(point.close)) map.set(point.date, point.close);
  }
  return map.size > 0 ? { kind: "exact", map } : null;
}

function buildAsOfLeg(series: DailyCandle[] | undefined): LegLookup | null {
  if (!series || series.length === 0) return null;
  const rows: AsOfRow[] = [];
  for (const point of series) {
    if (!Number.isFinite(point.close)) continue;
    const ms = Date.parse(`${point.date}T00:00:00Z`);
    if (Number.isNaN(ms)) continue;
    rows.push({ date: point.date, ms, close: point.close });
  }
  if (rows.length === 0) return null;
  rows.sort((a, b) => a.date.localeCompare(b.date));
  return { kind: "asOf", rows, cursor: -1 };
}

function buildLegLookup(leg: string, asOfSet: Set<string>, seriesMap: Record<string, DailyCandle[] | undefined>): LegLookup | null {
  const series = seriesMap[leg];
  return asOfSet.has(leg) ? buildAsOfLeg(series) : buildExactLeg(series);
}

function asOfValueAt(leg: Extract<LegLookup, { kind: "asOf" }>, dateMs: number): number | undefined {
  const rows = leg.rows;
  while (leg.cursor + 1 < rows.length && rows[leg.cursor + 1]!.ms <= dateMs) {
    leg.cursor += 1;
  }
  const row = rows[leg.cursor];
  if (!row) return undefined;
  const lagDays = Math.round((dateMs - row.ms) / MS_PER_DAY);
  if (lagDays > AS_OF_MAX_LAG_DAYS) return undefined;
  return row.close;
}

/** Deduplicated weekday-sorted unique dates of the leading leg (the trading axis). */
function tradingAxisDates(lead: LegLookup): string[] {
  const dates = lead.kind === "exact" ? [...lead.map.keys()] : lead.rows.map((r) => r.date);
  return [...new Set(dates)].sort((a, b) => a.localeCompare(b)).filter(isUtcWeekday);
}

/**
 * Aligns all legs of `spec` on the weekday-filtered trading axis (dates of `spec.legs[0]`).
 * Returns rows with one close per leg in `spec.legs` order; dates missing in any exact leg
 * (or served by an as-of leg older than AS_OF_MAX_LAG_DAYS) are dropped.
 */
export function alignSyntheticLegs(
  spec: SyntheticSpec,
  legSeriesMap: Record<string, DailyCandle[] | undefined>,
): Array<{ date: string; values: number[] }> {
  const asOfSet = new Set(spec.asOfLegs ?? []);
  const legs: LegLookup[] = [];
  for (const leg of spec.legs) {
    const lookup = buildLegLookup(leg, asOfSet, legSeriesMap);
    if (!lookup) return [];
    legs.push(lookup);
  }
  const lead = legs[0]!;
  const out: Array<{ date: string; values: number[] }> = [];
  for (const date of tradingAxisDates(lead)) {
    const dateMs = Date.parse(`${date}T00:00:00Z`);
    const values: number[] = [];
    let complete = true;
    for (const leg of legs) {
      const val = leg.kind === "exact" ? leg.map.get(date) : asOfValueAt(leg, dateMs);
      if (val === undefined) {
        complete = false;
        break;
      }
      values.push(val);
    }
    if (complete) out.push({ date, values });
  }
  return out;
}

function geomMean(xs: readonly number[]): number | null {
  if (xs.length === 0) return null;
  let sumLn = 0;
  for (const x of xs) {
    if (!(x > SYNTHETIC_DIV_EPS)) return null;
    sumLn += Math.log(x);
  }
  const v = Math.exp(sumLn / xs.length);
  return Number.isFinite(v) ? v : null;
}

/**
 * Операция над выровненными ногами (перенесено из synthetic-series.ts, Этап M2):
 * basket_ratio — отношение геометрических средних первых numeratorCount ног
 * к остальным, ×scale. Инвариантно к дате старта (равные лог-веса).
 */
export function evalSyntheticOp(
  op: SyntheticOp,
  values: number[],
  scale = 1,
  numeratorCount?: number,
): number | null {
  const a = values[0];
  const b = values[1];
  if (a === undefined || b === undefined) return null;
  let result: number;
  if (op === "ratio") {
    if (a <= 0 || b <= 0 || Math.abs(b) <= SYNTHETIC_DIV_EPS) return null;
    result = (a / b) * scale;
  } else if (op === "product") {
    if (a <= 0 || b <= 0) return null;
    result = a * b;
  } else if (op === "spread") {
    result = a - b;
  } else if (op === "basket_ratio") {
    const k = numeratorCount ?? 1;
    if (!(k > 0) || k >= values.length) return null;
    const num = geomMean(values.slice(0, k));
    const den = geomMean(values.slice(k));
    if (num === null || den === null || Math.abs(den) <= SYNTHETIC_DIV_EPS) return null;
    result = (num / den) * scale;
  } else {
    const c = values[2];
    if (c === undefined || a <= 0 || b <= 0 || c <= 0) return null;
    const denom = (b * c) / GRAMS_PER_TROY_OZ;
    if (denom <= SYNTHETIC_DIV_EPS) return null;
    result = a / denom;
  }
  return Number.isFinite(result) ? result : null;
}
