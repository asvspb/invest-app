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
import type { ChartSeriesKind, ChartUnit } from "@shared/candles-aggregate";
import { applyChartTheme, mainPriceFormat, type CandleStyle, type ChartSeries, type LowerPaneKind, type LowerSeries } from "./chart-theme";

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
  /** Non-null after mount: the single chart and its main series (pane 0). */
  const api = shallowRef<ChartRenderApi | null>(null);
  let chart: IChartApi | null = null;
  let candleSeries: ISeriesApi<"Candlestick"> | null = null;
  let lineSeries: ISeriesApi<"Line"> | null = null;
  /** Вид основной серии: переключается при выборе другого инструмента. */
  let mainKind: ChartSeriesKind = "ohlc";
  let overlays: ChartSeries[] = [];
  let lastOverlayStyles: OverlayStyle[] = [];
  let lastCandleStyle: CandleStyle | undefined;
  let lastCandles: ChartRenderInput["candles"] | null = null;
  let lower: LowerSeries[] = [];
  /** Последний состав видимых нижних панелей — нудж размера только при смене. */
  let lastLowerKey = "";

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

  /** (Re)creates the lower panes when their set changes; panes share the time scale. */
  function ensureLower(kinds: LowerKind[]): void {
    const api0 = chart;
    if (!api0) return;
    // Панели не пересоздаются: add/remove серии сбрасывает временную шкалу
    // Lightweight Charts и даёт кадр-вспышку с дефолтным масштабом. Серия каждого
    // вида создаётся один раз и переключается через visible; скрытая панель
    // схлопывается stretch-фактором (применяется только с форс-мажором ресайза).
    const visibleKey = kinds.join(",");
    for (const kind of ["obv", "rs"] as LowerKind[]) {
      let slot = lower.find((item) => item.kind === kind);
      if (!slot) {
        slot = { kind, series: api0.addSeries(LineSeries, { lineWidth: 2, priceLineVisible: false, visible: false }, api0.panes().length) };
        lower.push(slot);
      }
      slot.series.applyOptions({ visible: kinds.includes(kind) });
    }
    const panes = api0.panes();
    panes.forEach((pane, i) => pane.setStretchFactor(i === 0 ? MAIN_STRETCH : visibleKeyHas(lower, i, kinds) ? LOWER_STRETCH : 0.001));
    if (lastLowerKey !== visibleKey) {
      lastLowerKey = visibleKey;
      // Нудж размера: stretch-фактор скрытой панели применяется только после
      // пересчёта размеров контейнера.
      const host = el.value;
      if (host) {
        const width = host.style.width;
        host.style.width = `calc(${width || "100%"} - 1px)`;
        window.dispatchEvent(new Event("resize"));
        setTimeout(() => {
          host.style.width = width;
          window.dispatchEvent(new Event("resize"));
        }, 50);
      }
    }
  }

  /** Видима ли нижняя панель с индексом i (панель 0 — основная). */
  function visibleKeyHas(all: LowerSeries[], paneIndex: number, kinds: LowerKind[]): boolean {
    const slot = all[paneIndex - 1];
    return slot !== undefined && kinds.includes(slot.kind);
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
    ensureMainSeries(input.seriesKind);
    const series = mainSeries();
    if (!series) return;
    // Диапазон снимаем ДО любых манипуляций с сериями: добавление/удаление панели
    // (ensureLower) сбрасывает временную шкалу Lightweight Charts к fitContent.
    const prevRange = api0.timeScale().getVisibleLogicalRange();
    const dataChanged = input.candles !== lastCandles;
    const obvOn = input.obv !== null;
    const kinds: LowerKind[] = obvOn ? ["obv"] : [];
    if (input.rs !== null) kinds.push("rs");
    ensureLower(kinds);

    if (dataChanged) {
      lastCandles = input.candles;
      if (mainKind === "line") {
        (series as ISeriesApi<"Line">).setData(input.candles.map((c) => ({ time: c.date as Time, value: c.close })));
      } else {
        (series as ISeriesApi<"Candlestick">).setData(input.candles.map((c) => ({
          time: c.date as Time, open: c.open, high: c.high, low: c.low, close: c.close,
        })));
      }
    }
    // Формат оси: проценты годовых — «17.27 %», остальные значения — два знака.
    series.applyOptions({ priceFormat: mainPriceFormat(input.unit) });
    // Extra overlays hide instead of removal: add/remove серии сбрасывает шкалу времени.
    lastOverlayStyles = input.overlayStyles ?? [];
    lastCandleStyle = input.candleStyle;
    input.overlays.forEach((points, i) => {
      const overlaySeries = overlays[i] ?? api0.addSeries(LineSeries, { crosshairMarkerVisible: false }, 0);
      overlays[i] = overlaySeries;
      overlaySeries.applyOptions({ visible: true });
      overlaySeries.setData(toLine(points));
      const style = input.overlayStyles?.[i];
      if (style) overlaySeries.applyOptions({ ...(style.color ? { color: style.color } : {}), ...(style.lineWidth ? { lineWidth: style.lineWidth } : {}) });
    });
    for (let i = input.overlays.length; i < overlays.length; i += 1) {
      overlays[i]?.applyOptions({ visible: false });
    }
    lower.forEach((item) => {
      // Скрытой серии данные не трогаем: setData([]) (опустошение) сбрасывает
      // шкалу времени даже у невидимой серии — та самая кадр-вспышка.
      if (!kinds.includes(item.kind)) return;
      item.series.setData(toValues(item.kind === "obv" ? input.obv ?? [] : input.rs ?? []));
    });
    if (!prevRange) {
      // Первые данные после пустого состояния (смена тикера) — только fit.
      if (dataChanged) api0.timeScale().fitContent();
      return;
    }
    // Восстановление диапазона откладывается на следующий кадр: пересчёт шкалы
    // после add/remove серии Lightweight Charts применяет асинхронно и перекрыл бы
    // синхронное setVisibleLogicalRange — позиция графика «прыгала» бы к правому краю.
    requestAnimationFrame(() => {
      api0.timeScale().setVisibleLogicalRange(prevRange);
    });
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
    if (chart) applyChartTheme(chart, candleSeries, lineSeries, overlays, lower, lastOverlayStyles, lastCandleStyle);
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
    overlays = [];
    lower = [];
    lastLowerKey = "";
  }

  onUnmounted(dispose);

  return { hoveredDate, crosshair, api, mount, render, applyTheme, fit };
}
