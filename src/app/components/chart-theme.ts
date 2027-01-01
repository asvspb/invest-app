/**
 * @fileoverview Chart colours read from CSS tokens (no hardcoded hex); re-read on theme change.
 */

import { ColorType, CrosshairMode, LineStyle, PriceScaleMode, type IChartApi, type ISeriesApi, type LineData, type PriceFormat, type Time, type WhitespaceData } from "lightweight-charts";
import type { ChartUnit } from "@shared/candles-aggregate";
import { formatChartUnitValue } from "@shared/synthetic-series";
import type { IndicatorPoint } from "@shared/indicators";
import type { ChartSettings } from "@shared/chart-settings-types";
import type { ChartVolumeProfileSettings } from "@shared/chart-settings-vp";
import { isMacroPaneKind, MACRO_PANE_BY_KIND, type MacroPaneKind } from "@shared/macro-hist-specs";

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

export type LowerPaneKind = "obv-icalc" | "rsi" | "rs" | "ks-cycle" | MacroPaneKind;

/** Токен цвета нижней панели (для точки легенды). */
export function lowerColor(kind: LowerPaneKind | "obv"): string {
  const macroToken = isMacroPaneKind(kind) ? MACRO_PANE_BY_KIND.get(kind)?.dotColorToken : undefined;
  const token = macroToken
    ?? (kind === "rsi" || kind === "ks-cycle" ? "--color-primary" : kind === "rs" ? "--color-fetch" : kind === "ks-expect" ? "--color-warning" : "--color-secondary");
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
    // price: true — вертикальный зум мышкой по шкале; рассинхрон лейбла кроссхейра
    // после драга (LWC 5.4) лечится сбросом в useChartRender.onAxisPointerUp.
    axisPressedMouseMove: { time: true, price: true },
    axisDoubleClickReset: { time: true, price: true },
  },
} as const;

/** Длина риски делений шкалы. Внутренний отступ плашек оси = fontSize/12 × tickLength,
 *  поэтому ею же задаётся запас слева от значения в белой плашке кроссхейра (LWC 5.4). */
const AXIS_TICK_LENGTH = 9;

/** Только визуальные токены темы; структурные опции — в INITIAL_CHART_OPTIONS. */
function axesOptions(t: ChartTheme, horzLineVisible: boolean) {
  return {
    layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: t.textColor },
    grid: { vertLines: { color: t.gridColor }, horzLines: { color: t.gridColor } },
    rightPriceScale: { borderColor: t.borderColor, mode: PriceScaleMode.Normal, tickLength: AXIS_TICK_LENGTH },
    leftPriceScale: { mode: PriceScaleMode.Normal },
    timeScale: { borderColor: t.borderColor },
    // Crosshair lines and axis label plates from tokens: readable in both themes.
    // У линейного ряда нативную горизонталь выключаем: её рисует оверлей на уровне значения.
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: t.textColor, width: 1 as const, style: LineStyle.Dashed, labelVisible: false },
      horzLine: {
        color: t.textColor, width: 1 as const, style: LineStyle.Dashed, labelVisible: false, visible: horzLineVisible,
      },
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
  horzLineVisible = true,
): void {
  const t = readChartTheme();
  chart.applyOptions(axesOptions(t, horzLineVisible));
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

/** Формат оси цены: проценты — «17.27 %», пункты — «−3.55 п.п.», граммы — «0.329 г». */
export function mainPriceFormat(unit: ChartUnit): PriceFormat {
  if (unit === "%" || unit === "п.п.") {
    return { type: "custom", formatter: (price: number) => formatChartUnitValue(price, unit, 2), minMove: 0.01 };
  }
  if (unit === "г") {
    return { type: "custom", formatter: (price: number) => formatChartUnitValue(price, unit, 3), minMove: 0.001 };
  }
  return { type: "price", precision: 2, minMove: 0.01 };
}

/** null points become whitespace (a gap), never a fake 0. */
export function toLine(points: IndicatorPoint[]): Array<LineData | WhitespaceData> {
  return points.map((p) =>
    p.value === null ? { time: p.date as Time } : { time: p.date as Time, value: p.value });
}

/** Палитровые пресеты: пары под light/dark (Okabe–Ito для colorblind). */
const PALETTE_PRESETS: Record<string, Record<"light" | "dark", { up: string; down: string }>> = {
  classic: {
    light: { up: "#089981", down: "#f23645" },
    dark: { up: "#26a69a", down: "#ef5350" },
  },
  colorblind: {
    light: { up: "#009e73", down: "#d55e00" },
    dark: { up: "#00c2a0", down: "#ff8046" },
  },
  monochrome: {
    light: { up: "#555555", down: "#111111" },
    dark: { up: "#cccccc", down: "#666666" },
  },
};

/** Текущая дом-тема root'а (data-theme из theme.ts; fallback dark). */
export function domThemeNow(): "light" | "dark" {
  const theme = document.documentElement.getAttribute("data-theme");
  return theme === "light" ? "light" : "dark";
}

/**
 * Каскад палитры свечей (спека В5): userOverride (settings.candles, !== null) →
 * пресет по дом-теме → null (поля «Авто» адаптируются к теме в applyChartTheme).
 * null-цвета НЕ перезаписываются — тема адаптирует их сама, кастомы не стираются.
 */
export interface VolumeProfileColors {
  up: string;
  down: string;
  poc: string;
  va: string;
  text: string;
}

function tokenOr(name: string, fallback: string): string {
  const value = readToken(name);
  return value && value !== "transparent" ? value : fallback;
}

/** Цвета Volume Profile: пользовательские #rrggbb сохраняются, null («Авто») — из токенов темы. */
export function resolveVolumeProfileColors(
  domTheme: "light" | "dark" = domThemeNow(),
  vp: ChartVolumeProfileSettings,
): VolumeProfileColors {
  const light = domTheme === "light";
  return {
    up: vp.upColor ?? tokenOr("--color-success", light ? "#0a7f4f" : "#26a69a"),
    down: vp.downColor ?? tokenOr("--color-danger", light ? "#c62828" : "#ef5350"),
    poc: vp.pocColor ?? tokenOr("--color-warning", light ? "#b45309" : "#f59e0b"),
    va: vp.vaColor ?? tokenOr("--color-primary", light ? "#1d4ed8" : "#60a5fa"),
    text: tokenOr("--color-text-muted", light ? "#64748b" : "#94a3b8"),
  };
}

export function resolveChartCandleColors(settings: ChartSettings, domTheme: "light" | "dark" = domThemeNow()): CandleStyle {
  const c = settings.candles;
  const style: CandleStyle = {};
  const preset = c.palette !== "auto" ? PALETTE_PRESETS[c.palette]?.[domTheme] : undefined;
  const up = c.upColor ?? preset?.up ?? null;
  const down = c.downColor ?? preset?.down ?? null;
  if (up) { style.upColor = up; style.borderUpColor = up; }
  if (down) { style.downColor = down; style.borderDownColor = down; }
  if (c.wickUpColor) style.wickUpColor = c.wickUpColor;
  if (c.wickDownColor) style.wickDownColor = c.wickDownColor;
  style.borderVisible = c.borderVisible;
  style.wickVisible = c.wickVisible;
  return style;
}

