/**
 * @fileoverview LWC v5-жизненный цикл карточки «Динамика тела облигации»:
 * createChart, тема из CSS-токенов, синхрон формата цены, свечи/линия,
 * YTM на левой шкале, пунктир номинала / 100 % (один priceLine с владельцем).
 */

import { computed, onMounted, onUnmounted, ref, shallowRef, watch, type Ref } from "vue";
import {
  CandlestickSeries, LineSeries, LineStyle, createChart,
  type CandlestickData, type IChartApi, type ISeriesApi, type LineData, type PriceFormat,
  type Time, type WhitespaceData,
} from "lightweight-charts";
import { BOND_HISTORY_UI_TEXT, type BondHistoryPoint } from "@shared/bond-history";
import { formatDecimal } from "@shared/format";
import { readToken } from "./chart-theme";
import type { useBondHistory } from "./useBondHistory";

export type BondHistoryState = ReturnType<typeof useBondHistory>;
type RightSeries = ISeriesApi<"Candlestick"> | ISeriesApi<"Line">;
type PriceLineHandle = ReturnType<RightSeries["createPriceLine"]>;
interface ParLineHandle { line: PriceLineHandle; owner: RightSeries }
export interface BondHistoryChart {
  container: Ref<HTMLDivElement | null>;
  crosshair: Ref<{ point: BondHistoryPoint | null; date: string }>;
  clearCrosshair: () => void;
}
const CHART_HEIGHT = 340;

export function useBondHistoryChart(history: BondHistoryState): BondHistoryChart {
  const {
    unitMode, chartType, rangePreset, points, priceSeries, ytmSeries, parSeries,
    summary, rangeFrom, pointByDate, showParSeries, effectiveShowYtm,
  } = history;

  const crosshair = ref<{ point: BondHistoryPoint | null; date: string }>({ point: null, date: "" });
  const container = ref<HTMLDivElement | null>(null);
  const chart = shallowRef<IChartApi | null>(null);
  const candleSeries = shallowRef<ISeriesApi<"Candlestick"> | null>(null);
  const lineSeries = shallowRef<ISeriesApi<"Line"> | null>(null);
  const ytmSeriesApi = shallowRef<ISeriesApi<"Line"> | null>(null);
  const parSeriesApi = shallowRef<ISeriesApi<"Line"> | null>(null);
  const parLine = shallowRef<ParLineHandle | null>(null);

  const priceFormat = computed<PriceFormat>(() => ({
    type: "custom", minMove: 0.01,
    formatter: (value: number) => {
      if (unitMode.value === "rub") return `${formatDecimal(value)} ₽`;
      const suffix = unitMode.value === "pct" ? "%" : summary.value?.currencyLabel ?? "₽";
      return `${value.toFixed(2)} ${suffix}`;
    },
  }));

  function themeColors(): Record<"text" | "grid" | "border" | "up" | "down" | "ytm" | "par", string> {
    return {
      text: readToken("--color-text-muted"), grid: readToken("--color-divider"), border: readToken("--color-border"),
      up: readToken("--color-success"), down: readToken("--color-danger"), ytm: readToken("--color-fetch"),
      par: readToken("--color-text-secondary"),
    };
  }

  /** Формат оси цены синхронно на всех правых сериях (% / валюта номинала). */
  function syncPriceFormat(): void {
    const format = priceFormat.value;
    for (const series of [candleSeries.value, lineSeries.value, parSeriesApi.value]) series?.applyOptions({ priceFormat: format });
  }

  function buildChart(): void {
    const host = container.value;
    if (host === null) return;
    const c = themeColors();
    const instance = createChart(host, {
      autoSize: true, height: CHART_HEIGHT, crosshair: { mode: 1 },
      layout: { background: { color: "transparent" }, textColor: c.text, attributionLogo: false },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      rightPriceScale: { visible: true, borderColor: c.border },
      leftPriceScale: { visible: false, borderColor: c.border },
      timeScale: { rightOffset: 6, borderColor: c.border },
    });
    chart.value = instance;
    candleSeries.value = instance.addSeries(CandlestickSeries, { priceScaleId: "right" }, 0);
    lineSeries.value = instance.addSeries(LineSeries, { priceScaleId: "right", lineWidth: 2, priceLineVisible: false }, 0);
    ytmSeriesApi.value = instance.addSeries(LineSeries, {
      priceScaleId: "left", lineWidth: 1, crosshairMarkerVisible: false, priceLineVisible: false,
    }, 0);
    parSeriesApi.value = instance.addSeries(LineSeries, {
      priceScaleId: "right", lineWidth: 1, lineStyle: LineStyle.Dashed, priceLineVisible: false,
      crosshairMarkerVisible: false, lastValueVisible: false,
    }, 0);
    instance.subscribeCrosshairMove((param) => {
      const date = typeof param.time === "string" ? param.time : "";
      crosshair.value = { date, point: date === "" ? null : pointByDate.value.get(date) ?? null };
    });
    applyTheme();
    applyData();
  }

  function applyTheme(): void {
    const instance = chart.value;
    if (instance === null) return;
    const c = themeColors();
    instance.applyOptions({
      layout: { background: { color: "transparent" }, textColor: c.text },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      rightPriceScale: { borderColor: c.border }, leftPriceScale: { borderColor: c.border },
      timeScale: { borderColor: c.border },
    });
    candleSeries.value?.applyOptions({ upColor: c.up, downColor: c.down, borderUpColor: c.up,
      borderDownColor: c.down, wickUpColor: c.up, wickDownColor: c.down });
    lineSeries.value?.applyOptions({ color: c.up }); ytmSeriesApi.value?.applyOptions({ color: c.ytm });
    parSeriesApi.value?.applyOptions({ color: c.par });
    applyData();
  }

  function visiblePoints(): BondHistoryPoint[] {
    const from = rangeFrom.value;
    return from === null ? points.value : points.value.filter((point) => point.date >= from);
  }

  function applyData(): void {
    const candle = candleSeries.value, line = lineSeries.value;
    const ytm = ytmSeriesApi.value, par = parSeriesApi.value;
    if (candle === null || line === null || ytm === null || par === null) return;
    const visible = visiblePoints();
    const visibleDates = new Set(visible.map((point) => point.date));
    const { candles, line: lineData } = priceSeries.value;
    const inWindow = <T extends { time: string }>(items: T[]): T[] => items.filter((item) => visibleDates.has(item.time));
    syncPriceFormat();
    candle.setData(chartType.value === "candles" ? inWindow(candles) as CandlestickData<Time>[] : []);
    line.setData(chartType.value === "line"
      ? inWindow(lineData) as Array<LineData<Time> | WhitespaceData<Time>> : []);
    ytm.setData(effectiveShowYtm.value ? inWindow(ytmSeries.value) as Array<LineData<Time> | WhitespaceData<Time>> : []);
    par.setData(showParSeries.value ? inWindow(parSeries.value) as LineData<Time>[] : []);
    chart.value?.priceScale("left").applyOptions({ visible: effectiveShowYtm.value });
    syncParLine(visible);
    applyRange();
  }

  function clearParLine(): void {
    const handle = parLine.value;
    if (handle !== null) handle.owner.removePriceLine(handle.line);
    parLine.value = null;
  }

  function syncParLine(visible: BondHistoryPoint[]): void {
    clearParLine();
    const last = visible[visible.length - 1];
    if (!last || showParSeries.value || unitMode.value !== "pct") return;
    const owner: RightSeries | null = chartType.value === "candles" ? candleSeries.value : lineSeries.value;
    if (owner === null) return;
    parLine.value = {
      owner,
      line: owner.createPriceLine({
        price: 100, color: themeColors().par, lineWidth: 1, lineStyle: LineStyle.Dashed,
        axisLabelVisible: true, title: BOND_HISTORY_UI_TEXT.PAR_LINE,
      }),
    };
  }

  function applyRange(): void {
    const instance = chart.value;
    if (instance === null) return;
    const from = rangeFrom.value, last = points.value[points.value.length - 1];
    if (from === null || last === undefined || from <= (points.value[0]?.date ?? "")) {
      instance.timeScale().fitContent();
      return;
    }
    instance.timeScale().setVisibleRange({ from: from as Time, to: last.date as Time });
  }

  function clearCrosshair(): void { crosshair.value = { point: null, date: "" }; }
  function onThemeChanged(): void { applyTheme(); }
  onMounted(() => {
    buildChart();
    document.addEventListener("theme:changed", onThemeChanged);
  });
  onUnmounted(() => {
    document.removeEventListener("theme:changed", onThemeChanged);
    clearParLine();
    chart.value?.remove();
    chart.value = null;
  });
  watch([priceSeries, chartType, rangePreset, effectiveShowYtm, showParSeries, unitMode, points],
    () => applyData());
  return { container, crosshair, clearCrosshair };
}
