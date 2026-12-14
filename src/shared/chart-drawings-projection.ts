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

/** Шаг календаря на бар для W/M/Y (дни). */
const CALENDAR_STEP_W = 7;
const CALENDAR_STEP_M = 365.25 / 12;
const CALENDAR_STEP_Y = 365.25;
/** D: среднее по окну (MOEX ~252 торг. дн/год ⇒ 1.45), кламп 1..5. */
const DEFAULT_DAILY_STEP = 1.45;
const DAILY_WINDOW = 250;
const MIN_DAILY_STEP = 1;
const MAX_DAILY_STEP = 5;
/** Окно для оценки ширины бара в пикселях. */
const BAR_WIDTH_WINDOW = 20;
/** Доля ширины графика под поля справа (проекции) и минимальные поля в барах. */
export const RIGHT_MARGIN_RATIO = 0.25;
export const DEFAULT_FIT_BAR_SPACING = 0.5;
export const MIN_RIGHT_MARGIN_BARS = 20;

/** The narrow slice of the LWC time scale this module needs. */
export interface TimeScalePort {
  /** Pixel of a time present on the scale; null when it is absent. */
  timeToCoordinate(time: string): number | null;
  /** Nearest integer index (axis whitespace included); optional — fallback is the step formula. */
  timeToIndex?(time: string, findNearest: boolean): number | null;
  /** Pixel of an integer logical index; integer idx avoids the fractional-logical bug of LWC. */
  logicalToCoordinate?(logical: number): number | null;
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
 * Шаг календаря на бар: W/M/Y — фиксированный, D — среднее по окну (торговые
 * дни дают ~1.45, 24/7 BTC — 1.00), чтобы шаг не скакал от пн/вт и каникул.
 */
export function calendarStepDays(barDates: readonly string[], tf?: ChartTimeframe): number {
  if (tf === "W") return CALENDAR_STEP_W;
  if (tf === "M") return CALENDAR_STEP_M;
  if (tf === "Y") return CALENDAR_STEP_Y;
  const n = barDates.length;
  if (n < 2) return DEFAULT_DAILY_STEP;
  if (tf === "D") {
    const k = Math.min(n - 1, DAILY_WINDOW);
    const spanDays = (toMs(barDates[n - 1] as string) - toMs(barDates[n - 1 - k] as string)) / DAY_MS;
    if (!(spanDays > 0)) return DEFAULT_DAILY_STEP;
    return Math.min(MAX_DAILY_STEP, Math.max(MIN_DAILY_STEP, spanDays / k));
  }
  // Без tf (вызов из рендера): среднее по последним 60 барам без клампа.
  const k = Math.min(n - 1, 60);
  const avg = (toMs(barDates[n - 1] as string) - toMs(barDates[n - 1 - k] as string)) / (k * DAY_MS);
  return avg > 0 && Number.isFinite(avg) ? avg : DEFAULT_DAILY_STEP;
}

/** Ширина бара в пикселях по окну последних баров; null, если ряд короче двух. */
export function barWidthPx(barDates: readonly string[], scale: TimeScalePort): number | null {
  const span = Math.min(barDates.length - 1, BAR_WIDTH_WINDOW);
  if (span <= 0) return null;
  const xLast = scale.timeToCoordinate(barDates[barDates.length - 1] as string);
  const xRef = scale.timeToCoordinate(barDates[barDates.length - 1 - span] as string);
  if (xLast === null || xRef === null) return null;
  const width = (xLast - xRef) / span;
  return width > 1e-6 ? width : null;
}

/**
 * Pixel of `time` on the chart:
 * 1. an exact hit on the scale — the pixel of that bar;
 * 2. between two bars — pixel interpolation between their real bar times;
 * 3. inside the last bar (a fresh quote on a coarse timeframe) — the last bar's pixel;
 * 4. правее последнего бакета — экстраполяция: последний бар + шаг календаря;
 * 5. левее первого бара — прилипание к первому бару (rule A2).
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
  // Будущая зона: ближайшая ЦЕЛАЯ точка шкалы (axis-серия) — биекция без скачков на
  // выходных (FIX NOW #3); целочисленный idx обходит баг дробного logical в LWC.
  // Формула barsAhead/stepDays ниже остаётся фолбэком за пределами axis-ряда.
  if (timeMs > lastMs) {
    const idx = scale.timeToIndex?.(time, true);
    if (idx !== undefined && idx !== null && Number.isInteger(idx)) {
      const snapped = scale.logicalToCoordinate?.(idx);
      if (snapped !== null && snapped !== undefined) return snapped;
    }
  }
  // Inside the last bar (fresh quote on W/M/Y) — not "outside the range".
  if (timeMs > lastMs && timeMs <= toMs(bucketEnd(lastDate, tf))) {
    return scale.timeToCoordinate(lastDate);
  }
  // Left of the series — clamp to the first bar.
  if (timeMs < firstMs) return scale.timeToCoordinate(barDates[0] as string);
  // Правее последнего бакета — проекция в будущее (биекция к projectFutureDate).
  const xLast = scale.timeToCoordinate(lastDate);
  if (xLast === null) return null;
  const px = barWidthPx(barDates, scale);
  if (px === null) return xLast;
  const stepDays = calendarStepDays(barDates, tf);
  const barsAhead = (timeMs - lastMs) / DAY_MS / stepDays;
  return xLast + barsAhead * px;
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
 * Дата точки правее последнего бара: шаг календаря × число баров вправо,
 * с клипом по горизонту `MAX_PROJECTION_DAYS`. Обратна `projectTimeToX`.
 */
export function projectFutureDate(
  barDates: readonly string[],
  tf: ChartTimeframe,
  barsAhead: number,
  now: Date = new Date(),
): string {
  const lastDate = barDates[barDates.length - 1] as string;
  const lastMs = toMs(lastDate);
  const stepDays = calendarStepDays(barDates, tf);
  const deltaDays = Math.max(1, Math.round(Math.max(0, barsAhead) * stepDays));
  const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const limitMs = todayMs + MAX_PROJECTION_DAYS * DAY_MS;
  return toIso(Math.min(lastMs + deltaDays * DAY_MS, limitMs));
}

/**
 * Точки оси времени правее последнего бара (будущие годы и месяцы).
 * Календарь без дублей и дырок (FIX NOW #1): M — 1-е числа месяцев, Y — 1 января,
 * W — якоря недельных бакетов (+7 д), D — будни для 5-дневных рынков и каждый
 * день для 24/7. Горизонт — `MAX_PROJECTION_DAYS` от последнего бара.
 */
export function futureAxisDates(barDates: readonly string[], tf: ChartTimeframe): string[] {
  if (barDates.length === 0) return [];
  const lastDate = barDates[barDates.length - 1] as string;
  const lastMs = toMs(lastDate);
  const limitMs = lastMs + MAX_PROJECTION_DAYS * DAY_MS;
  const out: string[] = [];
  const push = (ms: number): void => {
    const iso = toIso(ms);
    if (ms > lastMs && iso !== out[out.length - 1]) out.push(iso);
  };
  if (tf === "M") {
    const from = new Date(lastMs);
    for (let i = 1; i <= 120; i += 1) {
      const ms = Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i, 1);
      if (ms > limitMs) break;
      push(ms);
    }
  } else if (tf === "Y") {
    const y = new Date(lastMs).getUTCFullYear();
    for (let i = 1; i <= 10; i += 1) push(Date.UTC(y + i, 0, 1));
  } else if (tf === "W") {
    for (let i = 1; i <= 522; i += 1) push(lastMs + i * 7 * DAY_MS);
  } else {
    // D: 5-дневные рынки — только будни; 24/7 (крипта) — каждый календарный день.
    const fiveDay = calendarStepDays(barDates, "D") > 1.15;
    let ms = lastMs;
    let guard = 0;
    while (ms < limitMs && guard < 4200) {
      ms += DAY_MS;
      guard += 1;
      const dow = new Date(ms).getUTCDay();
      if (fiveDay && (dow === 0 || dow === 6)) continue;
      push(ms);
    }
  }
  return out;
}

/** Логический диапазон после fitContent: история + поля справа (25 % ширины). */
export function computeFitLogicalRange(
  firstIdx: number,
  lastIdx: number,
  plotWidth: number,
  stepDays: number,
): { from: number; to: number } | null {
  if (lastIdx < firstIdx) return null;
  const dataSpan = lastIdx - firstIdx + 1;
  const safeWidth = plotWidth > 0 ? plotWidth : 800;
  const maxDefaultBars = Math.max(10, Math.floor(safeWidth / DEFAULT_FIT_BAR_SPACING));
  const visibleDataBars = Math.min(dataSpan, Math.max(1, Math.floor(maxDefaultBars * (1 - RIGHT_MARGIN_RATIO))));
  const ratioFactor = RIGHT_MARGIN_RATIO / (1 - RIGHT_MARGIN_RATIO);
  const rawMargin = Math.max(MIN_RIGHT_MARGIN_BARS, Math.round(visibleDataBars * ratioFactor));
  const maxHorizonBars = Math.max(1, Math.ceil(MAX_PROJECTION_DAYS / Math.max(1, stepDays)));
  const marginBars = Math.min(rawMargin, maxHorizonBars);
  return { from: lastIdx - visibleDataBars + 1, to: lastIdx + marginBars };
}
