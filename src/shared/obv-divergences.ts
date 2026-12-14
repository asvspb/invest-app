/**
 * @fileoverview Дивергенции OBV-iCalc по подтверждённым пивотам (вынесено из
 * obv-icalc.ts ради бюджета < 300 строк; отклонение от ТЗ A.1 задокументировано).
 */

const PIVOT_LEFT = 5;
const PIVOT_RIGHT = 3;
const PIVOT_MIN_DIST = 5;
const PIVOT_MAX_DIST = 60;

function isPivot(values: number[], index: number, left: number, right: number, low: boolean): boolean {
  const value = values[index];
  if (value === undefined) return false;
  for (let j = 1; j <= left; j += 1) {
    const other = values[index - j];
    if (other === undefined) return false;
    if (low ? value > other : value < other) return false;
  }
  for (let j = 1; j <= right; j += 1) {
    const other = values[index + j];
    if (other === undefined) return false;
    if (low ? value > other : value < other) return false;
  }
  return true;
}

/**
 * Дивергенции по подтверждённым пивотам (right баров после — без перерисовки).
 * Обычные: цена делает ниже лоу, OBV — выше (бычья) и наоборот (медвежья).
 * Возвращает индексы пивотов — даты проставляет вызывающий.
 */
export function findDivergences(obv: number[], lows: number[], highs: number[]): Array<{ index: number; kind: "bull" | "bear" }> {
  const result: Array<{ index: number; kind: "bull" | "bear" }> = [];
  let prevLow: { index: number; obv: number; price: number } | null = null;
  let prevHigh: { index: number; obv: number; price: number } | null = null;
  for (let i = 0; i < obv.length; i += 1) {
    if (isPivot(obv, i, PIVOT_LEFT, PIVOT_RIGHT, true)) {
      const price = lows[i] ?? 0;
      if (prevLow && i - prevLow.index >= PIVOT_MIN_DIST && i - prevLow.index <= PIVOT_MAX_DIST
        && price < prevLow.price && (obv[i] ?? 0) > prevLow.obv) {
        result.push({ index: i, kind: "bull" });
      }
      prevLow = { index: i, obv: obv[i] ?? 0, price };
    }
    if (isPivot(obv, i, PIVOT_LEFT, PIVOT_RIGHT, false)) {
      const price = highs[i] ?? 0;
      if (prevHigh && i - prevHigh.index >= PIVOT_MIN_DIST && i - prevHigh.index <= PIVOT_MAX_DIST
        && price > prevHigh.price && (obv[i] ?? 0) < prevHigh.obv) {
        result.push({ index: i, kind: "bear" });
      }
      prevHigh = { index: i, obv: obv[i] ?? 0, price };
    }
  }
  return result;
}
