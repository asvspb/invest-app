/**
 * @fileoverview Расчёт состояния кроссхейра «Графика» (координаты, цена, дата,
 * размеры шкал) — вынесено из useChartRender.ts для бюджета строк.
 */

import type { IChartApi, MouseEventParams, Time } from "lightweight-charts";
import type { ChartSeries } from "./chart-theme";
import { extractIsoTime } from "./chart-render-panes";

export interface CrosshairState {
  x: number;
  y: number;
  price: number | null;
  date: string | null;
  priceScaleWidth: number;
  timeScaleHeight: number;
}

export interface CrosshairHit {
  date: string | null;
  state: CrosshairState | null;
}

/** Значение линейного ряда на дату под курсором (КС, КБД, курс) из seriesData, а не из Y-координаты. */
function lineValueAt(param: MouseEventParams<Time>, series: ChartSeries): number | null {
  const item = param.seriesData?.get(series);
  if (item === undefined || !("value" in item)) return null;
  const value = item.value;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function crosshairStateOf(param: MouseEventParams<Time>, chart: IChartApi, series: ChartSeries): CrosshairHit {
  if (!param.point) return { date: null, state: null };
  const date = extractIsoTime(param.time);
  const pane0Height = chart.panes()[0]?.getHeight() ?? 0;
  let price: number | null = null;
  if (param.point.y <= pane0Height) {
    // Правая метка: у линии — значение ряда на дату курсора (Y с линией не связан),
    // у свечей — прежняя цена уровня курсора.
    price = series.seriesType() === "Line"
      ? lineValueAt(param, series)
      : series.coordinateToPrice(param.point.y);
    if (price !== null && !Number.isFinite(price)) price = null;
  }
  return {
    date,
    state: {
      x: param.point.x, y: param.point.y, date,
      price,
      priceScaleWidth: chart.priceScale("right").width(), timeScaleHeight: chart.timeScale().height(),
    },
  };
}
