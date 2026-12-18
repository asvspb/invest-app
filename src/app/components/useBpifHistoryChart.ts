/**
 * @fileoverview LWC v5-жизненный цикл карточки «История цены и iNAV»:
 * три линейных ряда (цена, iNAV, бенчмарк), тема из CSS-токенов, crosshair.
 */

import { onMounted, onUnmounted, ref, shallowRef, watch, type ComputedRef, type Ref } from "vue";
import {
  LineSeries, LineStyle, createChart,
  type IChartApi, type ISeriesApi, type LineData, type PriceFormat, type Time, type WhitespaceData,
} from "lightweight-charts";
import type {
  AlignedBpifHistoryRow,
  BpifHistoryChartData,
  BpifHistoryLinePoint,
  BpifHistoryMode,
} from "@shared/screener-bpif-history";
import { readToken } from "./chart-theme";

const CHART_HEIGHT = 300;

export interface BpifHistoryChartState {
  chartData: Ref<BpifHistoryChartData>;
  pointByDate: Ref<Map<string, AlignedBpifHistoryRow>>;
  mode: Ref<BpifHistoryMode>;
  showBenchmark: Ref<boolean>;
  hasBenchmark: ComputedRef<boolean>;
  hasInav: ComputedRef<boolean>;
}

export interface BpifHistoryChartHandle {
  container: Ref<HTMLDivElement | null>;
  crosshair: Ref<{ date: string; row: AlignedBpifHistoryRow | null }>;
  clearCrosshair: () => void;
}

function toLine(points: BpifHistoryLinePoint[]): Array<LineData<Time> | WhitespaceData<Time>> {
  return points.map((point) => (
    point.value === null
      ? { time: point.time as Time }
      : { time: point.time as Time, value: point.value }
  ));
}

export function useBpifHistoryChart(state: BpifHistoryChartState): BpifHistoryChartHandle {
  const container = ref<HTMLDivElement | null>(null);
  const crosshair = ref<{ date: string; row: AlignedBpifHistoryRow | null }>({ date: "", row: null });
  const chart = shallowRef<IChartApi | null>(null);
  const priceSeries = shallowRef<ISeriesApi<"Line"> | null>(null);
  const inavSeries = shallowRef<ISeriesApi<"Line"> | null>(null);
  const benchSeries = shallowRef<ISeriesApi<"Line"> | null>(null);

  function priceFormat(): PriceFormat {
    return {
      type: "custom",
      minMove: 0.001,
      formatter: (value: number) => {
        if (state.mode.value === "return") {
          return `${value > 0 ? "+" : ""}${value.toFixed(2)} %`;
        }
        return value >= 100 ? `${value.toFixed(1)} ₽` : `${value.toFixed(2)} ₽`;
      },
    };
  }

  function themeColors(): Record<"text" | "grid" | "border" | "price" | "inav" | "bench", string> {
    return {
      text: readToken("--color-text-muted"),
      grid: readToken("--color-divider"),
      border: readToken("--color-border"),
      price: readToken("--color-primary"),
      inav: readToken("--color-success"),
      bench: readToken("--color-text-secondary"),
    };
  }

  function applyData(): void {
    const price = priceSeries.value, inav = inavSeries.value, bench = benchSeries.value;
    if (price === null || inav === null || bench === null) return;
    const format = priceFormat();
    for (const series of [price, inav, bench]) series.applyOptions({ priceFormat: format });
    const data = state.chartData.value;
    price.setData(toLine(data.price));
    inav.setData(state.hasInav.value ? toLine(data.inav) : []);
    bench.setData(state.hasBenchmark.value && state.showBenchmark.value ? toLine(data.benchmark) : []);
    chart.value?.timeScale().fitContent();
  }

  function applyTheme(): void {
    const instance = chart.value;
    if (instance === null) return;
    const c = themeColors();
    instance.applyOptions({
      layout: { background: { color: "transparent" }, textColor: c.text },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      rightPriceScale: { borderColor: c.border },
      timeScale: { borderColor: c.border },
    });
    priceSeries.value?.applyOptions({ color: c.price });
    inavSeries.value?.applyOptions({ color: c.inav });
    benchSeries.value?.applyOptions({ color: c.bench });
  }

  function buildChart(): void {
    const host = container.value;
    if (host === null) return;
    const c = themeColors();
    const instance = createChart(host, {
      autoSize: true,
      height: CHART_HEIGHT,
      crosshair: { mode: 1 },
      layout: { background: { color: "transparent" }, textColor: c.text, attributionLogo: false },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      rightPriceScale: { visible: true, borderColor: c.border },
      timeScale: { rightOffset: 4, borderColor: c.border },
    });
    chart.value = instance;
    priceSeries.value = instance.addSeries(LineSeries, {
      priceScaleId: "right", lineWidth: 2, priceLineVisible: false,
    }, 0);
    inavSeries.value = instance.addSeries(LineSeries, {
      priceScaleId: "right", lineWidth: 2, priceLineVisible: false,
    }, 0);
    benchSeries.value = instance.addSeries(LineSeries, {
      priceScaleId: "right", lineWidth: 1, lineStyle: LineStyle.Dashed,
      priceLineVisible: false, crosshairMarkerVisible: false,
    }, 0);
    applyTheme();
    applyData();
    instance.subscribeCrosshairMove((param) => {
      const date = typeof param.time === "string" ? param.time : "";
      crosshair.value = { date, row: date === "" ? null : state.pointByDate.value.get(date) ?? null };
    });
  }

  function clearCrosshair(): void {
    crosshair.value = { date: "", row: null };
  }
  function onThemeChanged(): void {
    applyTheme();
  }

  onMounted(() => {
    buildChart();
    document.addEventListener("theme:changed", onThemeChanged);
  });
  onUnmounted(() => {
    document.removeEventListener("theme:changed", onThemeChanged);
    chart.value?.remove();
    chart.value = null;
  });

  watch([state.chartData, state.mode, state.showBenchmark, state.hasBenchmark, state.hasInav], () => {
    applyData();
  });

  return { container, crosshair, clearCrosshair };
}
