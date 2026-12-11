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
  overlayColors: string[];
  obvColor: string;
  rsColor: string;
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
    overlayColors: [read("--color-primary"), read("--color-fetch"), read("--color-warning")],
    obvColor: read("--color-secondary"),
    rsColor: read("--color-fetch"),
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
  };
}

export function applyChartTheme(
  chart: IChartApi,
  candle: ChartSeries | null,
  overlays: ChartSeries[],
  lower: ChartSeries[],
): void {
  const t = readChartTheme();
  chart.applyOptions(axesOptions(t));
  candle?.applyOptions({
    upColor: t.upColor, downColor: t.downColor, wickUpColor: t.upColor, wickDownColor: t.downColor,
    borderVisible: false,
  });
  overlays.forEach((series, i) => series.applyOptions({
    color: t.overlayColors[i % t.overlayColors.length] ?? t.textColor,
    lineWidth: 2,
    priceLineVisible: false,
  }));
  lower.forEach((series, i) => series.applyOptions({
    // Pane 1 is OBV (k/M/b suffixes on the axis); the RS line is a plain 100-based index.
    priceFormat: i === 0 ? { type: "volume" } : { type: "price", precision: 1, minMove: 0.1 },
    color: i === 0 ? t.obvColor : t.rsColor,
    lineWidth: 2,
    priceLineVisible: false,
  }));
}
