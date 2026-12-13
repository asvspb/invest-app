/**
 * @fileoverview One lightweight-charts v5 chart with built-in panes: pane 0 — candles +
 * overlay lines (EMA/SMA), then optional OBV, OBV-iCalc and RS panes (stretch factors).
 */

import { onUnmounted, ref, shallowRef, type Ref } from "vue";
import {
  CandlestickSeries, LineSeries, createChart, createSeriesMarkers,
  type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi,
  type MouseEventParams, type SeriesMarker, type Time,
} from "lightweight-charts";
import type { IndicatorPoint, RsPoint } from "@shared/indicators";
import type { ObvICalcResult } from "@shared/obv-icalc";
import type { ChartSeriesKind, ChartUnit } from "@shared/candles-aggregate";
import type { LiveQuote } from "@shared/quote-merge";
import { applyChartTheme, INITIAL_CHART_OPTIONS, mainPriceFormat, regimeColor, toLine, toValues, toValuesStyled, type CandleStyle, type ChartSeries, type LowerPaneKind, type LowerSeries, type OverlayKey, type OverlaySlot, type OverlayThemeStyle } from "./chart-theme";

/** Candles take 4 shares, every lower pane 1: 80/20 with one, 67/16.5/16.5 with two. */
const MAIN_STRETCH = 4, LOWER_STRETCH = 1;

/** null points become whitespace (a gap), never a fake 0; a null pane is not shown. */
export interface OverlayInput {
  key: OverlayKey;
  points: IndicatorPoint[];
  style?: OverlayThemeStyle;
}

/** null points become whitespace (a gap), never a fake 0; a null pane is not shown. */
export interface ChartRenderInput {
  candles: Array<{ date: string; open: number; high: number; low: number; close: number }>;
  overlays: OverlayInput[];
  candleStyle?: CandleStyle;
  obv: RsPoint[] | null;
  /** OBV-iCalc: точки с цветом режима + подтверждённые дивергенции. */
  obvICalc: ObvICalcResult | null;
  rs: RsPoint[] | null;
  /** Свечи или линия (доходности, курсы — одно значение на дату). */
  seriesKind: ChartSeriesKind;
  /** Единица значения: "" или "%". */
  unit: ChartUnit;
}

type LowerKind = LowerPaneKind;

export interface ChartRenderApi {
  chart: IChartApi;
  series: ChartSeries;
}

export interface CrosshairState {
  x: number; y: number;
  price: number | null; date: string | null;
  priceScaleWidth: number; timeScaleHeight: number;
}/** ISO date of a crosshair time: LWC may hand back the string or a BusinessDay object. */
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
  /** Non-null after mount: the single chart and its main series (pane 0). */
  const api = shallowRef<ChartRenderApi | null>(null);
  let chart: IChartApi | null = null;
  let candleSeries: ISeriesApi<"Candlestick"> | null = null;
  let lineSeries: ISeriesApi<"Line"> | null = null;
  /** Вид основной серии: переключается при выборе другого инструмента. */
  let mainKind: ChartSeriesKind = "ohlc";
  let lastCandleStyle: CandleStyle | undefined, lastCandles: ChartRenderInput["candles"] | null = null;
  let lastICalc: ObvICalcResult | null = null; // последний отрисованный OBV-iCalc (меняется и от флагов, не только от свечей)
  /** Слоты оверлеев по ключу индикатора: видимость/данные жёстко привязаны к нему. */
  const overlaySlots = new Map<OverlayKey, OverlaySlot>();
  let lower: LowerSeries[] = [];
  /** Маркеры дивергенций на серии OBV-iCalc. */
  const divMarkers = new Map<LowerPaneKind, ISeriesMarkersPluginApi<Time>>();

  function mainSeries(): ChartSeries | null {
    return mainKind === "line" ? lineSeries : candleSeries;
  }

  function onCrosshairMove(param: MouseEventParams<Time>): void {
    const series = mainSeries();
    if (!param.point || !chart || !series) {
      hoveredDate.value = null;
      crosshair.value = null;
      return;
    }
    const date = extractIsoTime(param.time);
    hoveredDate.value = date;
    const pane0Height = chart.panes()[0]?.getHeight() ?? 0;
    const inPane0 = param.point.y >= 0 && param.point.y <= pane0Height;
    const price = inPane0 ? series.coordinateToPrice(param.point.y) : null;
    crosshair.value = {
      x: param.point.x,
      y: param.point.y,
      price: price !== null && Number.isFinite(price) ? price : null,
      date,
      priceScaleWidth: chart.priceScale("right").width(),
      timeScaleHeight: chart.timeScale().height(),
    };
  }

  /** Lower panes toggle visibility in place; the panes themselves are created once. */
  function ensureLower(kinds: LowerKind[]): void {
    const api0 = chart;
    if (!api0) return;
    for (const kind of ["obv", "obv-icalc", "rs"] as LowerKind[]) {
      let slot = lower.find((item) => item.kind === kind);
      if (!slot) {
        const paneIndex = api0.panes().length;
        // Серия всегда visible:true, видимость — только панелью: visible:false не рисуется даже во включённой панели (регресс 40d661b).
        const series = api0.addSeries(LineSeries, { lineWidth: 2, priceLineVisible: false }, paneIndex);
        if (kind === "obv-icalc") divMarkers.set(kind, createSeriesMarkers<Time>(series, []));
        const pane = api0.panes()[paneIndex];
        pane?.setStretchFactor(LOWER_STRETCH);
        pane?.setVisible(false);
        slot = { kind, series, paneIndex, loaded: false };
        lower.push(slot);
      }
      // Видимость переключается ТОЛЬКО на панели: series.applyOptions({visible})
      // рядом с setVisible давал кадр-вспышку с пересбросом шкалы времени.
      const isOn = kinds.includes(kind);
      const pane = api0.panes()[slot.paneIndex];
      if (pane && pane.visible() !== isOn) pane.setVisible(isOn);
    }
  }

  /**
   * Пересоздаёт основную серию при смене вида (свечи ↔ линия).
   * api.value обновляется, чтобы рисунки перепривязались к новой серии.
   */
  function ensureMainSeries(kind: ChartSeriesKind): void {
    const api0 = chart;
    if (!api0) return;
    if (kind === mainKind && mainSeries()) return;
    if (candleSeries) { api0.removeSeries(candleSeries); candleSeries = null; }
    if (lineSeries) { api0.removeSeries(lineSeries); lineSeries = null; }
    mainKind = kind;
    if (kind === "line") lineSeries = api0.addSeries(LineSeries, { lineWidth: 2 }, 0);
    else candleSeries = api0.addSeries(CandlestickSeries, { borderVisible: false }, 0);
    const series = mainSeries();
    if (series) api.value = { chart: api0, series };
  }

  function render(input: ChartRenderInput): void {
    const api0 = chart;
    if (!api0) return;
    const prevKind = mainKind;
    ensureMainSeries(input.seriesKind);
    const kindChanged = mainKind !== prevKind;
    const series = mainSeries();
    if (!series) return;
    const prevRange = api0.timeScale().getVisibleLogicalRange();
    const dataChanged = input.candles !== lastCandles;
    const kinds: LowerKind[] = [];
    for (const [pane, kind] of [[input.obv, "obv"], [input.obvICalc, "obv-icalc"], [input.rs, "rs"]] as const) if (pane !== null) kinds.push(kind);
    const activeOverlays = new Map(input.overlays.map((item) => [item.key, item]));

    if (dataChanged || kindChanged) {
      lastCandles = input.candles;
      if (mainKind === "line") {
        (series as ISeriesApi<"Line">).setData(input.candles.map((c) => ({ time: c.date as Time, value: c.close })));
      } else {
        (series as ISeriesApi<"Candlestick">).setData(input.candles.map((c) =>
          ({ time: c.date as Time, open: c.open, high: c.high, low: c.low, close: c.close })));
      }
      // Даты предыдущего тикера не должны оставаться в скрытых сериях и оверлеях.
      for (const item of lower) {
        item.loaded = false;
        if (item.kind === "obv-icalc") divMarkers.get(item.kind)?.setMarkers([]); // маркеры прошлых дат не живут с новым тикером
        else if (!kinds.includes(item.kind)) item.series.setData([]);
      }
      for (const slot of overlaySlots.values()) {
        slot.loaded = false;
        if (!activeOverlays.has(slot.key)) slot.series.setData([]);
      }
    }
    ensureLower(kinds);
    // Формат оси: проценты годовые — «17.27 %», остальные значения — два знака.
    series.applyOptions({ priceFormat: mainPriceFormat(input.unit) });
    // Оверлеи по ключам индикаторов: видимость/данные жёстко привязаны к ключу,
    // порядок включения не влияет на слоты. Скрытие — без removeSeries
    // (add/remove серии сбрасывает шкалу времени).
    lastCandleStyle = input.candleStyle;
    for (const item of input.overlays) {
      let slot = overlaySlots.get(item.key);
      if (!slot) {
        slot = { key: item.key, series: api0.addSeries(LineSeries, { crosshairMarkerVisible: false, priceLineVisible: false, visible: false }, 0), loaded: false };
        overlaySlots.set(item.key, slot);
      }
      slot.style = item.style;
      if (!slot.loaded || dataChanged) {
        slot.series.setData(toLine(item.points));
        slot.loaded = true;
      }
      slot.series.applyOptions({
        visible: true,
        ...(item.style?.color ? { color: item.style.color } : {}),
        ...(item.style?.lineWidth ? { lineWidth: item.style.lineWidth } : {}),
      });
    }
    for (const slot of overlaySlots.values()) {
      if (!activeOverlays.has(slot.key)) slot.series.applyOptions({ visible: false });
    }
    lower.forEach((item) => {
      // Видимой серии данные нужны свежие; скрытой — ничего (setData([]) сбрасывает шкалу).
      if (!kinds.includes(item.kind)) return;
      if (item.kind === "obv-icalc") {
        // obvICalc — новый объект и при свечах, и при флагах (инверсия): сравнение по ссылке.
        const icalc = input.obvICalc!; if (item.loaded && !dataChanged && icalc === lastICalc) return; else lastICalc = icalc;
        item.series.setData(toValuesStyled(icalc.points.map((p) => ({ date: p.date, value: p.value, color: regimeColor(p.regime) }))));
        const markers: SeriesMarker<Time>[] = icalc.divergences.map((d) => ({
          time: d.date as Time,
          position: d.kind === "bull" ? "belowBar" : "aboveBar", shape: d.kind === "bull" ? "arrowUp" : "arrowDown",
          color: regimeColor(d.kind === "bull" ? "breakout-up" : "breakout-down"), text: d.kind === "bull" ? "Bull" : "Bear",
        }));
        divMarkers.get(item.kind)?.setMarkers(markers);
        item.loaded = true; return;
      }
      if (item.loaded && !dataChanged) return;
      item.series.setData(toValues(item.kind === "obv" ? input.obv ?? [] : input.rs ?? []));
      item.loaded = true;
    });
    if (!prevRange && dataChanged) api0.timeScale().fitContent();
  }

  /**
   * Точечное обновление последнего бара живой котировкой: series.update() без
   * setData() — так не сбрасываются масштаб и позиция прокрутки.
   */
  function updateLastBar(bar: LiveQuote): void {
    const series = mainSeries();
    if (!series) return;
    const point = {
      time: bar.date as Time,
      open: bar.open, high: bar.high, low: bar.low, close: bar.close,
    };
    if (mainKind === "line") {
      (series as ISeriesApi<"Line">).update({ time: point.time, value: bar.close });
    } else {
      (series as ISeriesApi<"Candlestick">).update(point);
    }
  }

  function mount(): void {
    if (!el.value || chart) return;
    chart = createChart(el.value, INITIAL_CHART_OPTIONS);
    candleSeries = chart.addSeries(CandlestickSeries, { borderVisible: false });
    chart.subscribeCrosshairMove(onCrosshairMove);
    chart.panes()[0]?.setStretchFactor(MAIN_STRETCH);
    api.value = { chart, series: candleSeries };
  }

  /** Fits the visible range to the data (after the tab was hidden at mount or a resize). */
  function fit(): void {
    chart?.timeScale().fitContent();
  }

  function resetPriceScale(): void {
    mainSeries()?.priceScale().applyOptions({ autoScale: true });
  }

  function resetView(): void {
    resetPriceScale();
    fit();
  }

  /** Re-reads the CSS tokens: call on mount and on `theme:changed`. */
  function applyTheme(): void {
    if (chart) applyChartTheme(chart, candleSeries, lineSeries, overlaySlots.values(), lower, lastCandleStyle);
  }

  function dispose(): void {
    api.value = null;
    if (chart) {
      chart.unsubscribeCrosshairMove(onCrosshairMove);
      chart.remove();
    }
    chart = null;
    candleSeries = null;
    lineSeries = null;
    overlaySlots.clear();
    lower = [];
    divMarkers.clear();
    lastCandles = null; lastICalc = null;
  }

  onUnmounted(dispose);

  return { hoveredDate, crosshair, api, mount, render, applyTheme, fit, resetPriceScale, resetView, updateLastBar };
}
