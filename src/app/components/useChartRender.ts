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
import { applyChartTheme, type ChartSeries, type LowerPaneKind, type LowerSeries } from "./chart-theme";

/** Candles take 4 shares, every lower pane 1: 80/20 with one, 67/16.5/16.5 with two. */
const MAIN_STRETCH = 4;
const LOWER_STRETCH = 1;

/** null points become whitespace (a gap), never a fake 0; a null pane is not shown. */
export interface ChartRenderInput {
  candles: Array<{ date: string; open: number; high: number; low: number; close: number }>;
  overlays: IndicatorPoint[][];
  obv: RsPoint[] | null;
  rs: RsPoint[] | null;
}

type LowerKind = LowerPaneKind;

export interface ChartRenderApi {
  chart: IChartApi;
  series: ISeriesApi<"Candlestick">;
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
  /** Non-null after mount: the single chart and its candle series (pane 0). */
  const api = shallowRef<ChartRenderApi | null>(null);
  let chart: IChartApi | null = null;
  let candleSeries: ISeriesApi<"Candlestick"> | null = null;
  let overlays: ChartSeries[] = [];
  let lower: LowerSeries[] = [];

  function onCrosshairMove(param: MouseEventParams<Time>): void {
    hoveredDate.value = param.point ? extractIsoTime(param.time) : null;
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
    input.overlays.forEach((points, i) => {
      const series = overlays[i] ?? api0.addSeries(LineSeries, {}, 0);
      overlays[i] = series;
      series.setData(toLine(points));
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
    if (chart) applyChartTheme(chart, candleSeries, overlays, lower);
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

  return { hoveredDate, api, mount, render, applyTheme, fit };
}
