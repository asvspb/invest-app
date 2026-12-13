/**
 * @fileoverview Фасад секторных данных: история и текущие значения живут в sector-candles.ts.
 * Оставлен как тонкая прослойка, чтобы не разъехались точки вызова (RS, снапшот недели).
 */

import type { SectorSeriesPoint } from "../src/shared/types";
import {
  IMOEX_TICKER,
  appendSectorPoint,
  backfillSectorCandles,
  fetchCurrent,
  getSectorSeriesPoints,
} from "./sector-candles";

export { IMOEX_TICKER, fetchCurrent };

/** Стартовый бэкфилл истории секторов. */
export async function backfillSectorHistory(): Promise<void> {
  await backfillSectorCandles();
}

/** Ряд сектора для computeRs6m (400 дней). */
export function getSeries(ticker: string): SectorSeriesPoint[] {
  return getSectorSeriesPoints(ticker);
}

/** Дописать/заменить точку заданной даты текущим значением индекса. */
export function touchSeries(ticker: string, value: number, date: string): void {
  appendSectorPoint(ticker, value, date);
}
