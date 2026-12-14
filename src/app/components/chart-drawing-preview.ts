/**
 * @fileoverview Сборка списка фигур для примитива (сохранённые + живое превью)
 * и клавиатурная обработка разметки (Escape / Delete).
 */

import { DRAWING_TOOL_POINTS, type ChartDrawing, type ChartDrawingTool, type DrawingPoint } from "@shared/chart-geometry";
import type { ShapeInput } from "./chart-drawing-render";
import { drawingColor, drawingOpacity } from "./chart-drawing-style";

const BLOCKED_KEYS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/** Сохранённые фигуры + живое превью создаваемой (id ""). */
export function buildDrawingShapes(
  drawings: readonly ChartDrawing[],
  tool: ChartDrawingTool | null,
  draft: readonly DrawingPoint[],
  cursor: DrawingPoint | null,
): ShapeInput[] {
  const list = drawings.map((d) => ({
    id: d.id, tool: d.tool_type, points: d.points, color: drawingColor(d.style_json), fillOpacity: drawingOpacity(d.style_json),
  }));
  if (!tool || draft.length === 0) return list;
  const arity = DRAWING_TOOL_POINTS[tool];
  const points = cursor ? [...draft, cursor].slice(0, arity) : [...draft];
  return [...list, { id: "", tool, points, preview: true }];
}

export interface DrawingKeyHandlers {
  /** Активен инструмент, выделение или перетаскивание — Escape принадлежит разметке. */
  active: boolean;
  selected: boolean;
  onEscape(): void;
  onDelete(): void;
}

/** Escape / Delete для разметки; поля ввода не перехватываем. */
export function handleDrawingKey(event: KeyboardEvent, h: DrawingKeyHandlers): void {
  if (BLOCKED_KEYS.has(document.activeElement?.tagName ?? "")) return;
  if (event.key === "Escape") {
    if (!h.active) return; // let the next handler act (e.g. exit fullscreen)
    event.stopImmediatePropagation();
    h.onEscape();
  } else if ((event.key === "Delete" || event.key === "Backspace") && h.selected) {
    event.preventDefault();
    h.onDelete();
  }
}
