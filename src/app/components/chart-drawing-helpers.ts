/**
 * @fileoverview Pure helpers of the drawings composable: texts, colours, pointer → (time, price)
 * and the "is the pointer inside the main plot" rule (pane 0, left of the price scale).
 */

import { type ChartDrawing, type ChartDrawingTool, type DrawingPoint } from "@shared/chart-geometry";
import { projectFutureDate, snapDateToBars } from "@shared/chart-drawings-projection";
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
): DrawingPoint | null {
  if (!api || barDates.length === 0) return null;
  const price = api.series.coordinateToPrice(point.y);
  if (price === null || price <= 0) return null;
  const scale = api.chart.timeScale();
  const lastDate = barDates[barDates.length - 1] as string;
  const prevDate = barDates.length > 1 ? barDates[barDates.length - 2] as string : null;
  const resolved = extractIsoTime(scale.coordinateToTime(point.x) ?? undefined);
  // Правее последнего бара — проекция по шагу баров (дата из whitespace-шкалы
  // слишком грубая: LWC отдаёт один и тот же момент на всём «пустом» хвосте).
  const xLast = scale.timeToCoordinate(lastDate);
  if (xLast !== null && point.x > xLast) {
    const xPrev = prevDate === null ? null : scale.timeToCoordinate(prevDate);
    const perBar = xPrev === null ? 1 : xLast - xPrev;
    if (perBar > 1e-6) return { time: projectFutureDate(lastDate, prevDate, (point.x - xLast) / perBar), price };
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
