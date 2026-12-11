/**
 * @fileoverview One lightweight-charts v5 chart with built-in panes:
 * pane 0 — candles + overlay lines (EMA/SMA), then optional OBV and RS panes.
 * The chart fills its container (autoSize); pane heights are split by stretch factors.
 */

import { onUnmounted, ref, shallowRef, type Ref } from "vue";
import {
  CandlestickSeries,
  LineSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type MouseEventParams,
  type Time,
  type WhitespaceData,
} from "lightweight-charts";
import type { IndicatorPoint, RsPoint } from "@shared/indicators";
import { applyChartTheme, type CandleStyle, type ChartSeries, type LowerPaneKind, type LowerSeries } from "./chart-theme";

/** Candles take 4 shares, every lower pane 1: 80/20 with one, 67/16.5/16.5 with two. */
const MAIN_STRETCH = 4;
const LOWER_STRETCH = 1;

export interface OverlayStyle {
  color?: string;
  lineWidth?: 1 | 2 | 3 | 4;
}

/** null points become whitespace (a gap), never a fake 0; a null pane is not shown. */
export interface ChartRenderInput {
  candles: Array<{ date: string; open: number; high: number; low: number; close: number }>;
  overlays: IndicatorPoint[][];
  overlayStyles?: OverlayStyle[];
  candleStyle?: CandleStyle;
  obv: RsPoint[] | null;
  rs: RsPoint[] | null;
}

type LowerKind = LowerPaneKind;

export interface ChartRenderApi {
  chart: IChartApi;
  series: ISeriesApi<"Candlestick">;
}

export interface CrosshairState {
  x: number;
  y: number;
  price: number | null;
  date: string | null;
  priceScaleWidth: number;
  timeScaleHeight: number;
}

function toLine(points: IndicatorPoint[]): Array<LineData | WhitespaceData> {
  return points.map((p) =>
    p.value === null ? { time: p.date as Time } : { time: p.date as Time, value: p.value });
}

function toValues(points: RsPoint[]): LineData[] {
  return points.map((p) => ({ time: p.date as Time, value: p.value }));
}

/** ISO date of a crosshair time: LWC may hand back the string or a BusinessDay object. */
export function extractIsoTime(time: Time | undefined): string | null {
  if (typeof time === "string") return time;
  if (typeof time === "object" && time !== null) {
    const day = time as { year?: unknown; month?: unknown; day?: unknown };
    if (typeof day.year === "number" && typeof day.month === "number" && typeof day.day === "number") {
      return [day.year, String(day.month).padStart(2, "0"), String(day.day).padStart(2, "0")].join("-");
    }
  }
  return null;
}

export function useChartRender(el: Ref<HTMLDivElement | null>) {
  /** Date under the crosshair; null = cursor left the chart (legend shows the last bar). */
  const hoveredDate = ref<string | null>(null);
  const crosshair = ref<CrosshairState | null>(null);
  /** Non-null after mount: the single chart and its candle series (pane 0). */
  const api = shallowRef<ChartRenderApi | null>(null);
  let chart: IChartApi | null = null;
  let candleSeries: ISeriesApi<"Candlestick"> | null = null;
  let overlays: ChartSeries[] = [];
  let lastOverlayStyles: OverlayStyle[] = [];
  let lastCandleStyle: CandleStyle | undefined;
  let lower: LowerSeries[] = [];

  function onCrosshairMove(param: MouseEventParams<Time>): void {
    if (!param.point || !chart || !candleSeries) {
      hoveredDate.value = null;
      crosshair.value = null;
      return;
    }
    const date = extractIsoTime(param.time);
    hoveredDate.value = date;
    const pane0Height = chart.panes()[0]?.getHeight() ?? 0;
    const inPane0 = param.point.y >= 0 && param.point.y <= pane0Height;
    const price = inPane0 ? candleSeries.coordinateToPrice(param.point.y) : null;
    crosshair.value = {
      x: param.point.x,
      y: param.point.y,
      price: price !== null && Number.isFinite(price) ? price : null,
      date,
      priceScaleWidth: chart.priceScale("right").width(),
      timeScaleHeight: chart.timeScale().height(),
    };
  }

  /** (Re)creates the lower panes when their set changes; panes share the time scale. */
  function ensureLower(kinds: LowerKind[]): void {
    const api0 = chart;
    const key = kinds.join(",");
    if (!api0 || key === lower.map((item) => item.kind).join(",")) return;
    // Removing the last series of a pane removes the pane itself.
    for (const item of lower) api0.removeSeries(item.series);
    lower = kinds.map((kind, i) => ({
      kind,
      series: api0.addSeries(LineSeries, { lineWidth: 2, priceLineVisible: false }, i + 1),
    }));
    api0.panes().forEach((pane, i) => pane.setStretchFactor(i === 0 ? MAIN_STRETCH : LOWER_STRETCH));
  }

  function render(input: ChartRenderInput): void {
    const api0 = chart;
    if (!api0 || !candleSeries) return;
    const obvOn = input.obv !== null;
    const kinds: LowerKind[] = obvOn ? ["obv"] : [];
    if (input.rs !== null) kinds.push("rs");
    ensureLower(kinds);

    candleSeries.setData(input.candles.map((c) => ({
      time: c.date as Time, open: c.open, high: c.high, low: c.low, close: c.close,
    })));
    // Extra overlay series are removed so hidden indicators leave no empty price range.
    while (overlays.length > input.overlays.length) {
      const extra = overlays.pop();
      if (extra) api0.removeSeries(extra);
    }
    lastOverlayStyles = input.overlayStyles ?? [];
    lastCandleStyle = input.candleStyle;
    input.overlays.forEach((points, i) => {
      const series = overlays[i] ?? api0.addSeries(LineSeries, { crosshairMarkerVisible: false }, 0);
      overlays[i] = series;
      series.setData(toLine(points));
      const style = input.overlayStyles?.[i];
      if (style) series.applyOptions({ ...(style.color ? { color: style.color } : {}), ...(style.lineWidth ? { lineWidth: style.lineWidth } : {}) });
    });
    lower.forEach((item) =>
      item.series.setData(toValues(item.kind === "obv" ? input.obv ?? [] : input.rs ?? [])));
    api0.timeScale().fitContent();
  }

  function mount(): void {
    if (!el.value || chart) return;
    chart = createChart(el.value, { autoSize: true });
    candleSeries = chart.addSeries(CandlestickSeries, { borderVisible: false });
    chart.subscribeCrosshairMove(onCrosshairMove);
    api.value = { chart, series: candleSeries };
  }

  /** Fits the visible range to the data (after the tab was hidden at mount or a resize). */
  function fit(): void {
    chart?.timeScale().fitContent();
  }

  /** Re-reads the CSS tokens: call on mount and on `theme:changed`. */
  function applyTheme(): void {
    if (chart) applyChartTheme(chart, candleSeries, overlays, lower, lastOverlayStyles, lastCandleStyle);
  }

  function dispose(): void {
    api.value = null;
    if (chart) {
      chart.unsubscribeCrosshairMove(onCrosshairMove);
      chart.remove();
    }
    chart = null;
    candleSeries = null;
    overlays = [];
    lower = [];
  }

  onUnmounted(dispose);

  return { hoveredDate, crosshair, api, mount, render, applyTheme, fit };
}
