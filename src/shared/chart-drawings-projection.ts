/**
 * @fileoverview Projection of drawing anchors onto the chart by TIME (not by index).
 *
 * LWC v5 keeps one logical space per chart — the union of the dates of all series —
 * so an index taken from the main series does not address the scale. Projecting by
 * time removes that coupling: `timeToCoordinate` gives the exact pixel of a bar and
 * the space between two bars is interpolated in pixels between two real bar times.
 *
 * Pure functions (no DOM), see docs/ai/spec-chart-drawings-shift-fix.md.
 */

import type { ChartTimeframe } from "./candles-aggregate";

const DAY_MS = 86_400_000;

/** The narrow slice of the LWC time scale this module needs. */
export interface TimeScalePort {
  /** Pixel of a time present on the scale; null when it is absent. */
  timeToCoordinate(time: string): number | null;
}

function toMs(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

function toIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/**
 * Last day of the bucket a bar belongs to:
 * D — the bar's day; W — the bar's week (a bar is dated Monday ⇒ +6 days);
 * M — the end of the bar's month; Y — the end of the bar's year.
 */
export function bucketEnd(barDate: string, tf: ChartTimeframe): string {
  const ms = toMs(barDate);
  if (Number.isNaN(ms)) return barDate;
  const date = new Date(ms);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  if (tf === "D") return barDate;
  if (tf === "W") return toIso(ms + 6 * DAY_MS);
  if (tf === "M") return toIso(Date.UTC(year, month, daysInMonth(year, month)));
  return toIso(Date.UTC(year, 11, 31));
}

/** Index of the last bar strictly before `time`; -1 when there is none. */
function barIndexBefore(barDates: readonly string[], timeMs: number): number {
  let lo = 0;
  let hi = barDates.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const midMs = toMs(barDates[mid] as string);
    if (midMs < timeMs) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/**
 * Pixel of `time` on the chart:
 * 1. an exact hit on the scale — the pixel of that bar;
 * 2. between two bars — pixel interpolation between their real bar times;
 * 3. inside the last bar (a fresh quote on a coarse timeframe) — the last bar's pixel;
 * 4. outside the range — clamped to the first / last bar (rule A2).
 */
export function projectTimeToX(
  time: string,
  barDates: readonly string[],
  scale: TimeScalePort,
  tf: ChartTimeframe,
): number | null {
  if (barDates.length === 0) return null;
  const exact = scale.timeToCoordinate(time);
  if (exact !== null) return exact;
  const timeMs = toMs(time);
  if (Number.isNaN(timeMs)) return null;
  const lastIndex = barDates.length - 1;
  const lastDate = barDates[lastIndex] as string;
  const lastMs = toMs(lastDate);
  const firstMs = toMs(barDates[0] as string);
  // Between two bars: interpolate in pixels between the neighbouring bar times.
  const k = barIndexBefore(barDates, timeMs);
  if (k >= 0 && k < lastIndex) {
    const leftMs = toMs(barDates[k] as string);
    const rightMs = toMs(barDates[k + 1] as string);
    const xLeft = scale.timeToCoordinate(barDates[k] as string);
    const xRight = scale.timeToCoordinate(barDates[k + 1] as string);
    if (xLeft !== null && xRight !== null && rightMs > leftMs) {
      const frac = (timeMs - leftMs) / (rightMs - leftMs);
      return xLeft + frac * (xRight - xLeft);
    }
  }
  // Inside the last bar (fresh quote on W/M/Y) — not "outside the range".
  if (timeMs > lastMs && timeMs <= toMs(bucketEnd(lastDate, tf))) {
    return scale.timeToCoordinate(lastDate);
  }
  // Outside the range: clamp to the edge of the series.
  if (timeMs < firstMs) return scale.timeToCoordinate(barDates[0] as string);
  return scale.timeToCoordinate(lastDate);
}

/**
 * Date of the pointer, snapped into the bars: never a date of the future and
 * never a date before the first bar.
 */
export function snapDateToBars(
  time: string | null,
  barDates: readonly string[],
  tf: ChartTimeframe,
): string | null {
  if (barDates.length === 0) return null;
  const first = barDates[0] as string;
  const last = barDates[barDates.length - 1] as string;
  if (!time) return last;
  const ms = toMs(time);
  if (Number.isNaN(ms)) return last;
  if (ms < toMs(first)) return first;
  if (ms > toMs(bucketEnd(last, tf))) return last;
  return time;
}

/**
 * Горизонт проекции вправо: клик правее последнего бара даёт дату в будущем.
 * Совпадает с серверным `MAX_FUTURE_DAYS` (`server/chart-drawings.ts`) — что
 * клиент нарисует, то сервер и примет.
 */
export const MAX_PROJECTION_DAYS = 3650;

/**
 * Дата точки, поставленной правее последнего бара: шаг баров (последние два)
 * × число баров вправо, с клипом по горизонту `MAX_PROJECTION_DAYS`.
 * Шаг = 1 день, если предыдущего бара нет (единственный бар в ряду).
 */
export function projectFutureDate(
  lastDate: string,
  prevDate: string | null,
  barsAhead: number,
  now: Date = new Date(),
): string {
  const lastMs = toMs(lastDate);
  const stepDays = prevDate === null
    ? 1
    : Math.max(1, Math.round((lastMs - toMs(prevDate)) / DAY_MS));
  const bars = Math.max(1, Math.round(barsAhead));
  const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const limitMs = todayMs + MAX_PROJECTION_DAYS * DAY_MS;
  return toIso(Math.min(lastMs + bars * stepDays * DAY_MS, limitMs));
}
