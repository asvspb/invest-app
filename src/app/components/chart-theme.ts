/**
 * @fileoverview Chart colours read from CSS tokens (no hardcoded hex); re-read on theme change.
 */

import { ColorType, CrosshairMode, LineStyle, PriceScaleMode, type IChartApi, type ISeriesApi, type LineData, type PriceFormat, type Time, type WhitespaceData } from "lightweight-charts";
import type { ChartUnit } from "@shared/candles-aggregate";
import type { IndicatorPoint } from "@shared/indicators";

export type ChartSeries = ISeriesApi<"Candlestick"> | ISeriesApi<"Line">;

interface ChartTheme {
  textColor: string;
  gridColor: string;
  borderColor: string;
  upColor: string;
  downColor: string;
  obvColor: string;
  rsColor: string;
  surfaceSubtle: string;
}

export type LowerPaneKind = "obv-icalc" | "rsi" | "rs";

/** Токен цвета нижней панели (для точки легенды). */
export function lowerColor(kind: LowerPaneKind | "obv"): string {
  const token = kind === "rsi" ? "--color-primary" : kind === "rs" ? "--color-fetch" : "--color-secondary";
  return readToken(token);
}

/** Цвет линии/маркера OBV-iCalc по режиму относительно MA/полос (токены темы). */
export function regimeColor(regime: "breakout-up" | "breakout-down" | "up" | "down" | "neutral"): string {
  const token = regime === "breakout-up" ? "--color-success"
    : regime === "breakout-down" ? "--color-danger"
    : regime === "up" ? "--color-primary"
    : regime === "down" ? "--color-warning"
    : "--color-text-muted";
  return readToken(token);
}

/** CSS token of the root (empty → transparent), e.g. for drawing colours. */
export function readToken(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "transparent";
}

function readChartTheme(): ChartTheme {
  const read = readToken;
  return {
    textColor: read("--color-text-muted"),
    gridColor: read("--color-divider"),
    borderColor: read("--color-border"),
    upColor: read("--color-success"),
    downColor: read("--color-danger"),
    obvColor: read("--color-secondary"),
    rsColor: read("--color-secondary"),
    surfaceSubtle: read("--color-surface-subtle"),
  };
}

/** Правый отступ графика, бары (задаётся один раз при создании). */
const DEFAULT_RIGHT_OFFSET = 54;
/** Минимальный шаг бара: разблокирует 10-летнюю проекцию даже на 900 px. */
const MIN_BAR_SPACING = 0.25;

/**
 * Одноразовые опции createChart: всё, что LWC применяет через invalidation
 * (rightOffset, lock, handleScroll), живёт только здесь — applyOptions при
 * каждой перерисовке сбрасывал бы прокрученный график (setRightOffset без
 * проверки равенства кладёт ApplyRightOffset в очередь rAF).
 */
export const INITIAL_CHART_OPTIONS = {
  autoSize: true,
  timeScale: { rightOffset: DEFAULT_RIGHT_OFFSET, lockVisibleTimeRangeOnResize: true, minBarSpacing: MIN_BAR_SPACING },
  handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
  handleScale: {
    mouseWheel: true,
    pinch: true,
    // price: false — после перетаскивания ценовой шкалы LWC 5.4 рассинхронизирует
    // кроссхейр: линия и лейбл цены под курсором показывают значение, не совпадающее
    // с делениями оси (наблюдение 15.12.2026, RU05Y: «0.06 %» там, где ось ~10).
    // Вертикальный пан перетаскиванием внутри плейта (handleScroll) и «Сбросить
    // масштаб» остаются.
    axisPressedMouseMove: { time: true, price: false },
    axisDoubleClickReset: { time: true, price: true },
  },
} as const;

/** Длина риски делений шкалы. Внутренний отступ плашек оси = fontSize/12 × tickLength,
 *  поэтому ею же задаётся запас слева от значения в белой плашке кроссхейра (LWC 5.4). */
const AXIS_TICK_LENGTH = 9;

/** Только визуальные токены темы; структурные опции — в INITIAL_CHART_OPTIONS. */
function axesOptions(t: ChartTheme) {
  return {
    layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: t.textColor },
    grid: { vertLines: { color: t.gridColor }, horzLines: { color: t.gridColor } },
    rightPriceScale: { borderColor: t.borderColor, mode: PriceScaleMode.Normal, tickLength: AXIS_TICK_LENGTH },
    leftPriceScale: { mode: PriceScaleMode.Normal },
    timeScale: { borderColor: t.borderColor },
    // Crosshair lines and axis label plates from tokens: readable in both themes.
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: t.textColor, width: 1 as const, style: LineStyle.Dashed, labelVisible: false },
      horzLine: { color: t.textColor, width: 1 as const, style: LineStyle.Dashed, labelVisible: false },
    },
  };
}

export interface OverlayThemeStyle { color?: string; lineWidth?: 1 | 2 | 3 | 4 }

/** Ключ оверлея: слот серии жёстко привязан к индикатору, а не к порядку включения. */
export type OverlayKey = "ema20" | "sma50" | "sma200";

export interface OverlaySlot {
  key: OverlayKey;
  series: ChartSeries;
  loaded: boolean; // данные серии актуальны для текущего тикера
  style?: OverlayThemeStyle;
}

/** Токен цвета оверлея по ключу (для серии и точки легенды). */
const OVERLAY_TOKENS: Record<OverlayKey, string> = {
  ema20: "--color-primary",
  sma50: "--color-fetch",
  sma200: "--color-warning",
};

export function overlayColorByKey(key: OverlayKey): string {
  return readToken(OVERLAY_TOKENS[key]);
}

export interface CandleStyle {
  upColor?: string;
  downColor?: string;
  borderUpColor?: string;
  borderDownColor?: string;
  wickUpColor?: string;
  wickDownColor?: string;
  borderVisible?: boolean;
  wickVisible?: boolean;
}

export function applyChartTheme(
  chart: IChartApi,
  candle: ISeriesApi<"Candlestick"> | null,
  line: ISeriesApi<"Line"> | null,
  overlays: Iterable<OverlaySlot>,
  candleStyle?: CandleStyle,
): void {
  const t = readChartTheme();
  chart.applyOptions(axesOptions(t));
  candle?.applyOptions({
    upColor: candleStyle?.upColor ?? t.upColor,
    downColor: candleStyle?.downColor ?? t.downColor,
    borderUpColor: candleStyle?.upColor ?? t.upColor,
    borderDownColor: candleStyle?.downColor ?? t.downColor,
    wickUpColor: candleStyle?.upColor ?? t.upColor,
    wickDownColor: candleStyle?.downColor ?? t.downColor,
    borderVisible: candleStyle?.borderVisible ?? false,
    wickVisible: candleStyle?.wickVisible ?? true,
  });
  // Линейный ряд (доходности, курсы) — тон линии основного цвета.
  line?.applyOptions({ color: overlayColorByKey("ema20"), lineWidth: 2, priceLineVisible: false });
  for (const slot of overlays) slot.series.applyOptions({
    color: slot.style?.color ?? overlayColorByKey(slot.key),
    lineWidth: slot.style?.lineWidth ?? 2,
    priceLineVisible: false,
    crosshairMarkerVisible: false,
  });
  // Нижние панели красит chart-render-panes.lowerPaneStyle (useChartRender.applyTheme).
}

/** Формат оси цены: проценты — «17.27 %», обычные значения — два знака. */
export function mainPriceFormat(unit: ChartUnit): PriceFormat {
  if (unit === "%") {
    return { type: "custom", formatter: (price: number) => `${price.toFixed(2)} %`, minMove: 0.01 };
  }
  return { type: "price", precision: 2, minMove: 0.01 };
}

/** null points become whitespace (a gap), never a fake 0. */
export function toLine(points: IndicatorPoint[]): Array<LineData | WhitespaceData> {
  return points.map((p) =>
    p.value === null ? { time: p.date as Time } : { time: p.date as Time, value: p.value });
}
