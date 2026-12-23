/**
 * @fileoverview Pure helpers of the drawings composable: texts, colours, pointer → (time, price)
 * and the "is the pointer inside the main plot" rule (pane 0, left of the price scale).
 */

import { type ChartDrawing, type ChartDrawingTool, type DrawingPoint } from "@shared/chart-geometry";
import { barWidthPx, projectFutureDate, snapDateToBars } from "@shared/chart-drawings-projection";
import { isSyntheticNegativeAllowed } from "@shared/synthetic-series";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import { apiFetchRaw, type ApiResponse } from "../api-client";
import { readToken } from "./chart-theme";
import { extractIsoTime } from "./chart-render-panes";
import { refreshTrendPalette } from "./chart-trend-colors";
import type { DrawingsPrimitive } from "./chart-primitives";
import type { ChartRenderApi } from "./useChartRender";

export const ERROR_TEXT = {
  load: "не удалось загрузить разметку",
  save: "не удалось сохранить разметку — нужен доступ на запись",
  /** Клик при активном инструменте за пределами цен (ниже нуля, шкала, панели RS/OBV). */
  place: "точка не поставлена: кликайте в основном поле графика (для ценовых рядов — выше нуля)",
} as const;

/** SSOT-флаг отрицательных цен: синтетические спреды (SYN:ZCYC_10Y2Y) допускают price <= 0. */
export const allowNegativePrice = isSyntheticNegativeAllowed;

const TOKENS = { line: "--color-fetch", handle: "--color-warning", text: "--color-text-muted" };
export const FILL_ALPHA = 0.12;

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Drawing colours from CSS tokens (re-read on theme change). */
export function applyDrawingColors(primitive: DrawingsPrimitive): void {
  const token = readToken;
  primitive.colors = {
    line: token(TOKENS.line),
    selected: token(TOKENS.handle),
    handle: token(TOKENS.handle),
    text: token(TOKENS.text),
    fill: `rgba(${token("--color-fetch-rgb")}, ${FILL_ALPHA})`,
  };
  refreshTrendPalette();
  primitive.requestRedraw();
}

export interface LocalPoint {
  x: number;
  y: number;
}

/** Pointer position relative to the chart container. */
export function localPoint(event: PointerEvent, el: HTMLElement | null): LocalPoint | null {
  const box = el?.getBoundingClientRect();
  return box ? { x: event.clientX - box.left, y: event.clientY - box.top } : null;
}

/** Границы главного плейта (без шкалы цен); null, если размеры ещё не посчитаны. */
export function plotBounds(api: ChartRenderApi | null, el: HTMLElement | null): { width: number; height: number } | null {
  if (!api || !el) return null;
  const paneHeight = api.chart.panes()[0]?.getHTMLElement()?.getBoundingClientRect().height ?? 0;
  const width = el.clientWidth - api.chart.priceScale("right").width();
  return width > 0 && paneHeight > 0 ? { width, height: paneHeight } : null;
}

/** The main plot only: pane 0 vertically and left of the right price scale. */
export function inMainPlot(api: ChartRenderApi | null, el: HTMLElement | null, x: number, y: number): boolean {
  const bounds = plotBounds(api, el);
  return bounds !== null && y >= 0 && y <= bounds.height && x >= 0 && x <= bounds.width;
}

/**
 * (x, y) in the main plot → { time, price }; null when the scale cannot resolve it.
 * Клик правее последнего бара даёт проекцию в будущее (до `MAX_PROJECTION_DAYS`),
 * внутри данных дата прилипает к бару.
 */
export function pointFromEvent(
  api: ChartRenderApi | null,
  point: LocalPoint,
  barDates: readonly string[],
  tf: ChartTimeframe,
  allowNegative = false,
): DrawingPoint | null {
  if (!api || barDates.length === 0) return null;
  const price = api.series.coordinateToPrice(point.y);
  if (price === null || !Number.isFinite(price) || (!allowNegative && price <= 0)) return null;
  const scale = api.chart.timeScale();
  const lastDate = barDates[barDates.length - 1] as string;
  const resolved = extractIsoTime(scale.coordinateToTime(point.x) ?? undefined);
  // Правее последнего бара — проекция в будущее. Биекция к axis-серии (FIX NOW #3):
  // дата ближайшей точки шкалы первична; формула шириной бара — только когда
  // координата правее конца axis-ряда (resolved === null).
  const xLast = scale.timeToCoordinate(lastDate);
  if (xLast !== null && point.x > xLast) {
    if (resolved !== null && resolved > lastDate) return { time: resolved, price };
    const px = barWidthPx(barDates, scale);
    if (px !== null) return { time: projectFutureDate(barDates, tf, (point.x - xLast) / px), price };
  }
  if (resolved !== null && resolved > lastDate) return { time: resolved, price };
  const time = resolved ?? edgeBarDate(scale, point.x, barDates);
  const snapped = snapDateToBars(time, barDates, tf);
  return snapped ? { time: snapped, price } : null;
}

/** Beyond the scale: the side of the pointer decides the first or the last bar. */
function edgeBarDate(
  scale: { timeToCoordinate(time: string): number | null },
  x: number,
  barDates: readonly string[],
): string {
  const xFirst = scale.timeToCoordinate(barDates[0] as string);
  if (xFirst !== null && x < xFirst) return barDates[0] as string;
  return barDates[barDates.length - 1] as string;
}

export function fetchDrawings(ticker: string): Promise<ApiResponse<{ drawings: ChartDrawing[] }>> {
  return apiFetchRaw<{ drawings: ChartDrawing[] }>(`/api/chart/drawings?ticker=${encodeURIComponent(ticker)}`);
}

/** TD-60-центр настроек: style_json новой фигуры = дефолты инструмента (спека В2). */
export function createDrawing(
  ticker: string,
  tool_type: ChartDrawingTool,
  points: DrawingPoint[],
  style_json?: string | null,
): Promise<ApiResponse<ChartDrawing>> {
  return apiFetchRaw<ChartDrawing>("/api/chart/drawings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ticker, tool_type, points, style_json: style_json ?? undefined }),
  });
}

export function patchDrawing(
  id: string,
  patch: { points?: DrawingPoint[]; style_json?: string | null },
): Promise<ApiResponse<ChartDrawing>> {
  return apiFetchRaw<ChartDrawing>(`/api/chart/drawings/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export function deleteDrawing(id: string): Promise<ApiResponse<null>> {
  return apiFetchRaw<null>(`/api/chart/drawings/${id}`, { method: "DELETE" });
}
