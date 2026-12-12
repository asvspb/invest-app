/**
 * @fileoverview Метаданные ряда графика: вид серии (свечи/линия) и единица
 * значения. Вынесено из chart-feed, чтобы тот не рос past 300 строк.
 */

import type { ChartSeriesKind, ChartUnit } from "../src/shared/candles-aggregate";
import { isCbrFxTicker, isCbrZcycTicker } from "./chart-cbr";

export interface ChartSeriesMeta {
  seriesKind: ChartSeriesKind;
  unit: ChartUnit;
}

/**
 * Доходности КБД — линия в % годовых; курс ЦБ — линия в рублях; MCFTR — линия
 * (индекс считается раз в сутки, свеча из одной точки бессмысленна).
 * Остальные ряды — свечи.
 */
export function seriesMetaFor(ticker: string): ChartSeriesMeta {
  if (isCbrZcycTicker(ticker)) return { seriesKind: "line", unit: "%" };
  if (isCbrFxTicker(ticker) || ticker === "MCFTR") return { seriesKind: "line", unit: "" };
  return { seriesKind: "ohlc", unit: "" };
}
