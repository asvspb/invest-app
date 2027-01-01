/**
 * @fileoverview Автоматические уровни Фибоначчи по all-time high / low текущего
 * отображаемого ряда (ТЗ spec-chart-auto-fib): внутренние уровни FIB_RATIOS
 * от 0 до 1 (без расширений), визуал и цвета ручного fib-инструмента.
 * Чистое ядро без DOM; уровни считаются переиспользуемой fibLevels() из chart-geometry.ts.
 */

import { fibLevels, type DrawingPoint } from "./chart-geometry";

/** Сетка начинается на 5 баров левее бара all-time high (в единицах ТФ). */
export const AUTO_FIB_START_OFFSET_BARS = 5;
/** Порог вырожденного диапазона цен (плоский ряд → null). */
export const AUTO_FIB_PRICE_EPS = 1e-12;

export type AutoFibDirection = "up" | "down";

export interface AutoFibCandle {
  date: string;
  high: number;
  low: number;
}

/** Один уровень: внутренний ratio из FIB_RATIOS (0..1, без расширений) и его цена. */
export interface AutoFibLevel {
  ratio: number;
  price: number;
}

export interface AutoFibResult {
  direction: AutoFibDirection;
  high: number;
  low: number;
  highIndex: number;
  lowIndex: number;
  highDate: string;
  lowDate: string;
  anchorIndex: number;
  startIndex: number;
  startDate: string;
  endDate: string;
  levels: AutoFibLevel[];
}

/**
 * Уровни между экстремумами по хронологии: idxLow <= idxHigh → "up"
 * (p1 = low, p2 = high — коррекция вниз), иначе "down" (восстановление вверх).
 * Равные экстремумы → первое вхождение (строгие > и <). Null на пустом/плоском ряде.
 */
export function computeAutoFib(candles: readonly AutoFibCandle[], offsetBars = AUTO_FIB_START_OFFSET_BARS): AutoFibResult | null {
  let maxHigh = -Infinity, highIndex = -1, highDate = "";
  let minLow = Infinity, lowIndex = -1, lowDate = "";
  let lastValidIndex = -1;
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (!c || !c.date || !Number.isFinite(c.high) || !Number.isFinite(c.low)) continue;
    const barHigh = Math.max(c.high, c.low);
    const barLow = Math.min(c.high, c.low);
    lastValidIndex = i;
    if (barHigh > maxHigh) { maxHigh = barHigh; highIndex = i; highDate = c.date; }
    if (barLow < minLow) { minLow = barLow; lowIndex = i; lowDate = c.date; }
  }
  if (highIndex < 0 || lowIndex < 0 || lastValidIndex < 0) return null;
  if (maxHigh - minLow <= AUTO_FIB_PRICE_EPS) return null;

  const direction: AutoFibDirection = lowIndex <= highIndex ? "up" : "down";
  const p1: DrawingPoint = direction === "up" ? { time: lowDate, price: minLow } : { time: highDate, price: maxHigh };
  const p2: DrawingPoint = direction === "up" ? { time: highDate, price: maxHigh } : { time: lowDate, price: minLow };
  const levels: AutoFibLevel[] = fibLevels(p1, p2)
    .filter((l) => !l.isExtension)
    // Number() гасит бинарный дрейф FP (180.900…03 → 180.9) — эталон G1–G8 ТЗ.
    .map((l) => ({ ratio: l.ratio, price: Number(l.price.toFixed(10)) }));

  const safeOffset = Number.isFinite(offsetBars) && offsetBars > 0 ? Math.floor(offsetBars) : 0;
  const anchorIndex = highIndex;
  let startIndex = Math.max(0, anchorIndex - safeOffset);
  while (startIndex < anchorIndex && !candles[startIndex]?.date) startIndex += 1;
  return {
    direction, high: maxHigh, low: minLow, highIndex, lowIndex, highDate, lowDate,
    anchorIndex, startIndex,
    startDate: candles[startIndex]?.date ?? highDate,
    endDate: candles[lastValidIndex]?.date ?? highDate,
    levels,
  };
}

/** O(1)-гард живого тика: true только когда бар пробил ATH или ATL текущей сетки. */
export function needsAutoFibLiveUpdate(current: AutoFibResult | null, liveBar: AutoFibCandle | null): boolean {
  if (!liveBar || !Number.isFinite(liveBar.high) || !Number.isFinite(liveBar.low)) return false;
  const barHigh = Math.max(liveBar.high, liveBar.low);
  const barLow = Math.min(liveBar.high, liveBar.low);
  if (current === null) return barHigh - barLow > AUTO_FIB_PRICE_EPS;
  return barHigh > current.high || barLow < current.low;
}
