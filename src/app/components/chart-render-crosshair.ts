/**
 * @fileoverview Расчёт состояния кроссхейра «Графика» (координаты, цена, дата,
 * размеры шкал) — вынесено из useChartRender.ts для бюджета строк.
 */

import type { IChartApi, MouseEventParams, Time } from "lightweight-charts";
import type { ChartSeriesKind } from "@shared/candles-aggregate";
import type { ChartSeries } from "./chart-theme";
import { extractIsoTime } from "./chart-render-panes";

export interface CrosshairState {
  x: number;
  /** Y привязанной метки/горизонтали; null — скрыть правую метку и .tv-xhair-hline. */
  y: number | null;
  price: number | null;
  date: string | null;
  /** Наша горизонталь .tv-xhair-hline (только линия внутри pane 0; у свечей её рисует LWC). */
  showHorzLine: boolean;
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

/** Правая метка свечей: цена уровня курсора в главной панели (TV-семантика). */
function cursorPriceAt(param: MouseEventParams<Time>, chart: IChartApi, series: ChartSeries): number | null {
  const point = param.point;
  if (!point || point.y > (chart.panes()[0]?.getHeight() ?? 0)) return null;
  const price = series.coordinateToPrice(point.y);
  return price !== null && Number.isFinite(price) ? price : null;
}

export function crosshairStateOf(
  param: MouseEventParams<Time>,
  chart: IChartApi,
  series: ChartSeries,
  seriesKind: ChartSeriesKind,
): CrosshairHit {
  const point = param.point;
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return { date: null, state: null };
  const date = extractIsoTime(param.time);
  const isMainPane = param.paneIndex === undefined || param.paneIndex === 0;
  const priceScaleWidth = chart.priceScale("right").width();
  const timeScaleHeight = chart.timeScale().height();

  if (seriesKind === "line") {
    // Линейный ряд: метка и горизонталь — на уровне значения ряда на дату курсора
    // (Y-координата курсора с линией не связана); нативную horzLine у линии выключает useChartRender.
    let y: number | null = null;
    let price: number | null = null;
    if (isMainPane) {
      const value = lineValueAt(param, series);
      const coord = value === null ? null : series.priceToCoordinate(value);
      const pane0Height = chart.panes()[0]?.getHeight() ?? 0;
      if (value !== null && coord !== null && Number.isFinite(coord) && coord >= 0 && coord <= pane0Height) {
        y = coord;
        price = value;
      }
    }
    if (price === null && date === null) return { date: null, state: null };
    return {
      date,
      state: { x: point.x, y, date, price, showHorzLine: price !== null, priceScaleWidth, timeScaleHeight },
    };
  }

  // Свечи: прежняя TV-семантика — цена уровня курсора, горизонталь рисует LWC.
  const price = isMainPane ? cursorPriceAt(param, chart, series) : null;
  return {
    date,
    state: { x: point.x, y: point.y, date, price, showHorzLine: false, priceScaleWidth, timeScaleHeight },
  };
}
