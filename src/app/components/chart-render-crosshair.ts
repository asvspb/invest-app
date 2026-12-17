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

export function crosshairStateOf(param: MouseEventParams<Time>, chart: IChartApi, series: ChartSeries): CrosshairHit {
  if (!param.point) return { date: null, state: null };
  const date = extractIsoTime(param.time);
  const pane0Height = chart.panes()[0]?.getHeight() ?? 0;
  const price = param.point.y <= pane0Height ? series.coordinateToPrice(param.point.y) : null;
  return {
    date,
    state: {
      x: param.point.x, y: param.point.y, date,
      price: price !== null && Number.isFinite(price) ? price : null,
      priceScaleWidth: chart.priceScale("right").width(), timeScaleHeight: chart.timeScale().height(),
    },
  };
}
