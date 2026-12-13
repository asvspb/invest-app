/**
 * @fileoverview Chart colours read from CSS tokens (no hardcoded hex); re-read on theme change.
 */

import { ColorType, CrosshairMode, LineStyle, PriceScaleMode, type IChartApi, type ISeriesApi, type LineData, type PriceFormat, type Time, type WhitespaceData } from "lightweight-charts";
import type { ChartUnit } from "@shared/candles-aggregate";
import type { IndicatorPoint, RsPoint } from "@shared/indicators";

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

export type LowerPaneKind = "obv" | "obv-icalc" | "rs";

export interface LowerSeries {
  kind: LowerPaneKind;
  series: ChartSeries;
  /** Индекс панели серии (создаются в фиксированном порядке: obv=1, rs=2). */
  paneIndex: number;
  /** Данные серии актуальны для текущего тикера (скрытые серии не обновляются). */
  loaded: boolean;
}

/** Token of an overlay line by its index (0 = EMA, 1 = SMA 50, 2 = SMA 200) — for legend dots. */
export function overlayColor(index: number): string {
  const tokens = ["--color-primary", "--color-fetch", "--color-warning"];
  return readToken(tokens[index % tokens.length] ?? "--color-text-muted");
}

export function lowerColor(kind: LowerPaneKind): string {
  const token = kind === "obv" ? "--color-secondary" : kind === "obv-icalc" ? "--color-warning" : "--color-fetch";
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

/**
 * Одноразовые опции createChart: всё, что LWC применяет через invalidation
 * (rightOffset, lock, handleScroll), живёт только здесь — applyOptions при
 * каждой перерисовке сбрасывал бы прокрученный график (setRightOffset без
 * проверки равенства кладёт ApplyRightOffset в очередь rAF).
 */
export const INITIAL_CHART_OPTIONS = {
  autoSize: true,
  timeScale: { rightOffset: DEFAULT_RIGHT_OFFSET, lockVisibleTimeRangeOnResize: true },
  handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
  handleScale: {
    mouseWheel: true,
    pinch: true,
    axisPressedMouseMove: { time: true, price: true },
    axisDoubleClickReset: { time: true, price: true },
  },
} as const;

/** Только визуальные токены темы; структурные опции — в INITIAL_CHART_OPTIONS. */
function axesOptions(t: ChartTheme) {
  return {
    layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: t.textColor },
    grid: { vertLines: { color: t.gridColor }, horzLines: { color: t.gridColor } },
    rightPriceScale: { borderColor: t.borderColor, mode: PriceScaleMode.Normal },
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

export interface OverlayThemeStyle {
  color?: string;
  lineWidth?: 1 | 2 | 3 | 4;
}

/** Ключ оверлея: слот серии жёстко привязан к индикатору, а не к порядку включения. */
export type OverlayKey = "ema20" | "sma50" | "sma200";

export interface OverlaySlot {
  key: OverlayKey;
  series: ChartSeries;
  /** Данные серии актуальны для текущего тикера. */
  loaded: boolean;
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
  /** Lower panes with an explicit kind: RS must not get the OBV format/colour when OBV is off. */
  lower: LowerSeries[],
  candleStyle?: CandleStyle,
): void {
  const t = readChartTheme();
  chart.applyOptions(axesOptions(t));
  candle?.applyOptions({
    upColor: candleStyle?.upColor ?? t.upColor,
    downColor: candleStyle?.downColor ?? t.downColor,
    borderUpColor: candleStyle?.borderUpColor ?? t.upColor,
    borderDownColor: candleStyle?.borderDownColor ?? t.downColor,
    wickUpColor: candleStyle?.wickUpColor ?? t.upColor,
    wickDownColor: candleStyle?.wickDownColor ?? t.downColor,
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
  lower.forEach(({ kind, series }) => series.applyOptions({
    // OBV axes use k/M/b suffixes; the RS line is a plain 100-based index.
    priceFormat: kind === "rs" ? { type: "price", precision: 1, minMove: 0.1 } : { type: "volume" },
    color: lowerColor(kind),
    lineWidth: 2,
    priceLineVisible: false,
  }));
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

/** Values series (OBV/RS): every point has a number. */
export function toValues(points: RsPoint[]): LineData[] {
  return points.map((p) => ({ time: p.date as Time, value: p.value }));
}

/** Значение + необязательный цвет точки (режим OBV-iCalc): точечная окраска линии. */
export function toValuesStyled(points: RsPoint[]): LineData[] {
  return points.map((p) => {
    const color = (p as RsPoint & { color?: string }).color;
    return color ? { time: p.date as Time, value: p.value, color } : { time: p.date as Time, value: p.value };
  });
}
