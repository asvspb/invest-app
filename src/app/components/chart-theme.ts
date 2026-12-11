/**
 * @fileoverview Chart colours read from CSS tokens (no hardcoded hex); re-read on theme change.
 */

import { ColorType, PriceScaleMode, type IChartApi, type ISeriesApi } from "lightweight-charts";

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

export type LowerPaneKind = "obv" | "rs";

export interface LowerSeries {
  kind: LowerPaneKind;
  series: ChartSeries;
}

/** Token of an overlay line by its index (0 = EMA, 1 = SMA 50, 2 = SMA 200) — for legend dots. */
export function overlayColor(index: number): string {
  const tokens = ["--color-primary", "--color-fetch", "--color-warning"];
  return readToken(tokens[index % tokens.length] ?? "--color-text-muted");
}

export function lowerColor(kind: LowerPaneKind): string {
  return readToken(kind === "obv" ? "--color-secondary" : "--color-fetch");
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

/** Shared axes styling; the price scale is always linear (fixed by the spec). */
function axesOptions(t: ChartTheme) {
  return {
    layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: t.textColor },
    grid: { vertLines: { color: t.gridColor }, horzLines: { color: t.gridColor } },
    rightPriceScale: { borderColor: t.borderColor, mode: PriceScaleMode.Normal },
    leftPriceScale: { mode: PriceScaleMode.Normal },
    timeScale: { borderColor: t.borderColor },
    // Crosshair lines and axis label plates from tokens: readable in both themes.
    crosshair: {
      vertLine: { color: t.borderColor, labelBackgroundColor: t.surfaceSubtle },
      horzLine: { color: t.borderColor, labelBackgroundColor: t.surfaceSubtle },
    },
  };
}

export function applyChartTheme(
  chart: IChartApi,
  candle: ChartSeries | null,
  overlays: ChartSeries[],
  /** Lower panes with an explicit kind: RS must not get the OBV format/colour when OBV is off. */
  lower: LowerSeries[],
): void {
  const t = readChartTheme();
  chart.applyOptions(axesOptions(t));
  candle?.applyOptions({
    upColor: t.upColor, downColor: t.downColor, wickUpColor: t.upColor, wickDownColor: t.downColor,
    borderVisible: false,
  });
  overlays.forEach((series, i) => series.applyOptions({
    color: overlayColor(i),
    lineWidth: 2,
    priceLineVisible: false,
  }));
  lower.forEach(({ kind, series }) => series.applyOptions({
    // OBV axis uses k/M/b suffixes; the RS line is a plain 100-based index.
    priceFormat: kind === "obv" ? { type: "volume" } : { type: "price", precision: 1, minMove: 0.1 },
    color: lowerColor(kind),
    lineWidth: 2,
    priceLineVisible: false,
  }));
}
