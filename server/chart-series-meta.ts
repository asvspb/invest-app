/**
 * @fileoverview Метаданные ряда графика: вид серии (свечи/линия) и единица
 * значения. Вынесено из chart-feed, чтобы тот не рос past 300 строк.
 */

import type { ChartSeriesKind, ChartUnit } from "../src/shared/candles-aggregate";
import { isCbrFxTicker, isCbrKeyRateTicker, isCbrZcycTicker } from "./chart-cbr";

export interface ChartSeriesMeta {
  seriesKind: ChartSeriesKind;
  unit: ChartUnit;
}

/**
 * Доходности КБД — линия в % годовых; курс ЦБ — линия в рублях; MCFTR и MREFTR —
 * линии (TR-индексы с плоскими барами O=H=L=C, свеча из одной точки бессмысленна).
 * Остальные ряды — свечи.
 */
export function seriesMetaFor(ticker: string): ChartSeriesMeta {
  if (isCbrZcycTicker(ticker) || isCbrKeyRateTicker(ticker)) return { seriesKind: "line", unit: "%" };
  // RUSFAR — ставка о/н (% годовых): линия без суффикса «%» на шкале (числа 14.11 и т.п.).
  if (ticker === "RUSFAR") return { seriesKind: "line", unit: "" };
  if (isCbrFxTicker(ticker) || ticker === "MCFTR" || ticker === "MREFTR" || ticker === "RUGBITR3Y") return { seriesKind: "line", unit: "" };
  return { seriesKind: "ohlc", unit: "" };
}
