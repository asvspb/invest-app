/**
 * @fileoverview One lightweight-charts v5 chart with built-in panes:
 * pane 0 — candles + overlay lines (EMA/SMA), then optional OBV and RS panes.
 */

import { onUnmounted, ref, shallowRef, type Ref } from "vue";
import {
  CandlestickSeries,
  LineSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type Time,
  type WhitespaceData,
} from "lightweight-charts";
import type { IndicatorPoint, RsPoint } from "@shared/indicators";
import { applyChartTheme, type ChartSeries } from "./chart-theme";

const MAIN_HEIGHT = 420;
const PANE_HEIGHT = 120;
const MAIN_STRETCH = 3;

/** null points become whitespace (a gap), never a fake 0; a null pane is not shown. */
export interface ChartRenderInput {
  candles: Array<{ date: string; open: number; high: number; low: number; close: number }>;
  overlays: IndicatorPoint[][];
  obv: RsPoint[] | null;
  rs: RsPoint[] | null;
}

type LowerKind = "obv" | "rs";

function toLine(points: IndicatorPoint[]): Array<LineData | WhitespaceData> {
  return points.map((p) =>
    p.value === null ? { time: p.date as Time } : { time: p.date as Time, value: p.value });
}

function toValues(points: RsPoint[]): LineData[] {
  return points.map((p) => ({ time: p.date as Time, value: p.value }));
}

export interface ChartRenderApi {
  chart: IChartApi;
  series: ISeriesApi<"Candlestick">;
}

export function useChartRender(el: Ref<HTMLDivElement | null>) {
  const height = ref(MAIN_HEIGHT);
  /** Non-null after mount: the single chart and its candle series (pane 0). */
  const api = shallowRef<ChartRenderApi | null>(null);
  let chart: IChartApi | null = null;
  let candleSeries: ISeriesApi<"Candlestick"> | null = null;
  let overlays: ChartSeries[] = [];
  let lower: ChartSeries[] = [];
  let lowerKey = "";

  /** (Re)creates the lower panes when their set changes; panes share the time scale. */
  function ensureLower(kinds: LowerKind[]): void {
    const key = kinds.join(",");
    const api = chart;
    if (!api || key === lowerKey) return;
    // Removing the last series of a pane removes the pane itself.
    for (const series of lower) api.removeSeries(series);
    lower = kinds.map((_, i) =>
      api.addSeries(LineSeries, { lineWidth: 2, priceLineVisible: false }, i + 1));
    api.panes()[0]?.setStretchFactor(MAIN_STRETCH);
    lowerKey = key;
  }

  function render(input: ChartRenderInput): void {
    const api = chart;
    if (!api || !candleSeries) return;
    const obvOn = input.obv !== null;
    const kinds: LowerKind[] = obvOn ? ["obv"] : [];
    if (input.rs !== null) kinds.push("rs");
    ensureLower(kinds);
    height.value = MAIN_HEIGHT + PANE_HEIGHT * kinds.length;

    candleSeries.setData(input.candles.map((c) => ({
      time: c.date as Time, open: c.open, high: c.high, low: c.low, close: c.close,
    })));
    // Extra overlay series are removed so hidden indicators leave no empty price range.
    while (overlays.length > input.overlays.length) {
      const extra = overlays.pop();
      if (extra) api.removeSeries(extra);
    }
    input.overlays.forEach((points, i) => {
      const series = overlays[i] ?? api.addSeries(LineSeries, {}, 0);
      overlays[i] = series;
      series.setData(toLine(points));
    });
    lower[0]?.setData(toValues((obvOn ? input.obv : input.rs) ?? []));
    lower[1]?.setData(toValues(input.rs ?? []));
    api.timeScale().fitContent();
  }

  function mount(): void {
    if (!el.value || chart) return;
    chart = createChart(el.value, { autoSize: true, height: height.value });
    candleSeries = chart.addSeries(CandlestickSeries, { borderVisible: false });
    api.value = { chart, series: candleSeries };
  }

  /** Re-reads the CSS tokens: call on mount and on `theme:changed`. */
  function applyTheme(): void {
    if (chart) applyChartTheme(chart, candleSeries, overlays, lower);
  }

  function dispose(): void {
    api.value = null;
    chart?.remove();
    chart = null;
    candleSeries = null;
    overlays = [];
    lower = [];
  }

  onUnmounted(dispose);

  return { height, api, mount, render, applyTheme };
}
