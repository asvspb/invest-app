/**
 * @fileoverview Pure helpers of the drawings composable: texts, colours, pointer → (time, price)
 * and the "is the pointer inside the main plot" rule (pane 0, left of the price scale).
 */

import { logicalToDate, type ChartDrawing, type ChartDrawingTool, type DrawingPoint } from "@shared/chart-geometry";
import { apiFetchRaw, type ApiResponse } from "../api-client";
import { readToken } from "./chart-theme";
import { refreshTrendPalette } from "./chart-trend-colors";
import type { DrawingsPrimitive } from "./chart-primitives";
import type { ChartRenderApi } from "./useChartRender";

export const ERROR_TEXT = {
  load: "не удалось загрузить разметку",
  save: "не удалось сохранить разметку — нужен доступ на запись",
} as const;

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

/** The main plot only: pane 0 vertically and left of the right price scale. */
export function inMainPlot(api: ChartRenderApi | null, el: HTMLElement | null, x: number, y: number): boolean {
  const pane = api?.chart.panes()[0]?.getHTMLElement();
  const paneHeight = pane?.getBoundingClientRect().height ?? 0;
  const plotWidth = (el?.clientWidth ?? 0) - (api?.chart.priceScale("right").width() ?? 0);
  return y >= 0 && y <= paneHeight && x >= 0 && x <= plotWidth;
}

/** (x, y) in the main plot → { time, price }; null when the scale cannot resolve it. */
export function pointFromEvent(
  api: ChartRenderApi | null,
  point: LocalPoint,
  barDates: readonly string[],
): DrawingPoint | null {
  if (!api) return null;
  const logical = api.chart.timeScale().coordinateToLogical(point.x);
  const price = api.series.coordinateToPrice(point.y);
  if (logical === null || price === null || price <= 0) return null;
  const time = logicalToDate(barDates, logical);
  return time ? { time, price } : null;
}

export function fetchDrawings(ticker: string): Promise<ApiResponse<{ drawings: ChartDrawing[] }>> {
  return apiFetchRaw<{ drawings: ChartDrawing[] }>(`/api/chart/drawings?ticker=${encodeURIComponent(ticker)}`);
}

export function createDrawing(
  ticker: string,
  tool_type: ChartDrawingTool,
  points: DrawingPoint[],
): Promise<ApiResponse<ChartDrawing>> {
  return apiFetchRaw<ChartDrawing>("/api/chart/drawings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ticker, tool_type, points }),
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
