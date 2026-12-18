/**
 * @fileoverview Серии и сводка «Динамика тела облигации»: % от номинала /
 * валюта номинала, YTM с честными разрывами, пунктир номинала, KPI.
 * Чистые функции; константы и нормализация единиц живут здесь же.
 */

import { addMonthsIso, parseIsoDate } from "./bond-dates";
import type { BondHistoryPoint, BondHistoryRange, BondHistorySummary, BondHistoryUnit } from "./bond-history";

export const PERCENT_PAR = 100;
export const DEFAULT_FACE_VALUE = 1000;
export const DEFAULT_FACE_UNIT = "RUB";
export const YTM_MIN_VALID = -50;
export const YTM_MAX_VALID = 200;
export const FACE_CHANGE_EPS = 0.01;
export const YTM_LOOKBACK_DAYS = 5;
export const TRADING_SESSION_MAIN = 3;
const CURRENCY_PRECISION = 2;
const SMALL_FACE_PRECISION = 4;
const SMALL_FACE_VALUE = 10;
const RANGE_MONTHS: Record<Exclude<BondHistoryRange, "all">, number> = { "3y": 36, "1y": 12, "6m": 6 };

export interface BondPriceCandle { time: string; open: number; high: number; low: number; close: number }
export interface BondLinePoint { time: string; value: number }
export interface BondWhitespacePoint { time: string }
export type BondYtmPoint = BondLinePoint | BondWhitespacePoint;

const numOrNull = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** "SUR"/"RUB" → "RUB" (рубль), прочее — верхний регистр; null → "RUB". */
export function normalizeFaceUnit(raw: unknown): string {
  if (typeof raw !== "string" || raw.trim() === "") return DEFAULT_FACE_UNIT;
  const unit = raw.trim().toUpperCase();
  return unit === "SUR" ? "RUB" : unit;
}

/** Подпись единицы: рубли → «₽», иначе сам код валюты. */
export function formatFaceUnit(unit: unknown): string {
  return normalizeFaceUnit(unit) === "RUB" ? "₽" : normalizeFaceUnit(unit);
}

/** Валидный YTM: конечное число, ≠ 0, в коридоре (−50; 200]; иначе null. */
export function isValidYtm(v: unknown): number | null {
  const n = numOrNull(v);
  if (n === null || n === 0) return null;
  return n > YTM_MIN_VALID && n <= YTM_MAX_VALID ? n : null;
}

function priceFor(point: BondHistoryPoint, unit: BondHistoryUnit): number {
  if (unit === "pct") return point.close;
  const precision = point.faceValue < SMALL_FACE_VALUE ? SMALL_FACE_PRECISION : CURRENCY_PRECISION;
  const raw = (point.close * point.faceValue) / PERCENT_PAR;
  const factor = Math.pow(10, precision);
  return Math.round(raw * factor) / factor;
}

/** Свечная и линейная серии цены в выбранной единице. */
export function toBondPriceSeries(
  points: BondHistoryPoint[],
  unit: BondHistoryUnit,
): { candles: BondPriceCandle[]; line: BondLinePoint[] } {
  const candles: BondPriceCandle[] = [];
  const line: BondLinePoint[] = [];
  for (const point of points) {
    const open = unit === "pct" ? point.open : priceFor({ ...point, close: point.open }, unit);
    const high = unit === "pct" ? point.high : priceFor({ ...point, close: point.high }, unit);
    const low = unit === "pct" ? point.low : priceFor({ ...point, close: point.low }, unit);
    const close = priceFor(point, unit);
    candles.push({
      time: point.date,
      open,
      high: Math.max(high, open, close),
      low: Math.min(low, open, close),
      close,
    });
    line.push({ time: point.date, value: close });
  }
  return { candles, line };
}

/** YTM: валидное значение — LineData, пропуск — WhitespaceData (без `value`). */
export function toBondYtmSeries(points: BondHistoryPoint[]): BondYtmPoint[] {
  return points.map((point) => {
    const ytm = isValidYtm(point.ytm);
    return ytm === null ? { time: point.date } : { time: point.date, value: ytm };
  });
}

/** Пунктир номинала во времени (для ОФЗ-ИН и амортизаций в режиме валюты). */
export function toBondParSeries(points: BondHistoryPoint[]): BondLinePoint[] {
  return points.map((point) => ({ time: point.date, value: point.faceValue }));
}

/** Сводка по видимому ряду: изменения, экстремумы, номинал, покрытие YTM. */
export function computeBondHistorySummary(
  points: BondHistoryPoint[],
  unit: BondHistoryUnit,
): BondHistorySummary | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return null;
  let minPrice = Infinity, maxPrice = -Infinity, minDate = last.date, maxDate = last.date;
  let minFace = Infinity, maxFace = -Infinity, ytmCount = 0;
  for (const point of points) {
    const price = priceFor(point, unit);
    if (price < minPrice) { minPrice = price; minDate = point.date; }
    if (price > maxPrice) { maxPrice = price; maxDate = point.date; }
    minFace = Math.min(minFace, point.faceValue);
    maxFace = Math.max(maxFace, point.faceValue);
    if (isValidYtm(point.ytm) !== null) ytmCount += 1;
  }
  const startPrice = priceFor(first, unit);
  const lastPrice = priceFor(last, unit);
  let lastYtm: number | null = null;
  for (let i = points.length - 1; i >= Math.max(0, points.length - YTM_LOOKBACK_DAYS); i -= 1) {
    const candidate = isValidYtm(points[i]?.ytm);
    if (candidate !== null) { lastYtm = candidate; break; }
  }
  return {
    firstDate: first.date,
    lastDate: last.date,
    tradingDays: points.length,
    startPrice,
    lastPrice,
    changeAbs: lastPrice - startPrice,
    changePct: startPrice > 0 ? (lastPrice / startPrice - 1) * PERCENT_PAR : 0,
    minPrice,
    minDate,
    maxPrice,
    maxDate,
    distanceFromParPp: last.close - PERCENT_PAR,
    firstFaceValue: first.faceValue,
    lastFaceValue: last.faceValue,
    faceValueChanged: Math.abs(maxFace - minFace) > FACE_CHANGE_EPS,
    lastYtm,
    hasYtm: lastYtm !== null,
    ytmCoveragePct: points.length > 0 ? (ytmCount / points.length) * PERCENT_PAR : 0,
    currencyLabel: formatFaceUnit(last.faceUnit),
  };
}

/** Начальная дата окна пресета (null — «с выпуска», весь ряд). */
export function computeRangeFromDate(lastDate: string, preset: BondHistoryRange): string | null {
  if (preset === "all") return null;
  if (parseIsoDate(lastDate) === null) return null;
  return addMonthsIso(lastDate, -RANGE_MONTHS[preset]);
}
