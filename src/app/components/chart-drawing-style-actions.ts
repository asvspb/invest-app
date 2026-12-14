/**
 * @fileoverview Style mutations of a selected drawing (colour, fill opacity).
 * Kept out of the composable: the rules (a manual colour wins, clearing the
 * colour keeps the opacity) must stay small and readable.
 */

import type { Ref } from "vue";
import type { ChartDrawing } from "@shared/chart-geometry";
import { ERROR_TEXT, patchDrawing } from "./chart-drawing-helpers";
import { buildDrawingStyle, drawingColor, drawingOpacity } from "./chart-drawing-style";

export interface DrawingStyleActions {
  previewSelectedColor(color: string | null): void;
  setSelectedColor(color: string | null): Promise<void>;
  previewSelectedOpacity(opacity: number): void;
  setSelectedOpacity(opacity: number): Promise<void>;
}

export function useDrawingStyleActions(
  drawings: Ref<ChartDrawing[]>,
  selectedId: Ref<string | null>,
  error: Ref<string>,
): DrawingStyleActions {
  let mutationSeq = 0;
  let committedStyleJson: { id: string; style_json: string | null } | null = null;

  function applyLocalStyle(id: string, styleJson: string | null): void {
    drawings.value = drawings.value.map((d) => (d.id === id ? { ...d, style_json: styleJson } : d));
  }

  function rememberStyle(id: string, styleJson: string | null): void {
    if (committedStyleJson?.id !== id) committedStyleJson = { id, style_json: styleJson };
  }

  function previewSelectedColor(color: string | null): void {
    const id = selectedId.value;
    if (!id) return;
    const current = drawings.value.find((d) => d.id === id);
    if (!current) return;
    rememberStyle(id, current.style_json);
    applyLocalStyle(id, buildDrawingStyle(color, drawingOpacity(current.style_json)));
  }

  async function setSelectedColor(color: string | null): Promise<void> {
    const id = selectedId.value;
    const current = id ? drawings.value.find((d) => d.id === id) : undefined;
    if (!id || !current) return;
    const prevStyle = committedStyleJson?.id === id ? committedStyleJson.style_json : current.style_json;
    // Clearing the colour (auto trend) keeps the opacity the user has set.
    const nextStyle = buildDrawingStyle(color, drawingOpacity(current.style_json));
    committedStyleJson = null;
    const seq = ++mutationSeq;
    error.value = "";
    applyLocalStyle(id, nextStyle);
    const res = await patchDrawing(id, { style_json: nextStyle });
    if (seq !== mutationSeq) return;
    if (res.ok && res.body) {
      drawings.value = drawings.value.map((d) => (d.id === id ? res.body! : d));
      return;
    }
    console.error("Chart drawing color patch failed:", res.status);
    error.value = ERROR_TEXT.save;
    applyLocalStyle(id, prevStyle);
  }

  function previewSelectedOpacity(opacity: number): void {
    const d = drawings.value.find((item) => item.id === selectedId.value);
    if (!d) return;
    rememberStyle(d.id, d.style_json);
    applyLocalStyle(d.id, buildDrawingStyle(drawingColor(d.style_json), Number(opacity.toFixed(2))));
  }

  async function setSelectedOpacity(opacity: number): Promise<void> {
    const d = drawings.value.find((item) => item.id === selectedId.value);
    if (!d) return;
    const nextStyle = buildDrawingStyle(drawingColor(d.style_json), Number(opacity.toFixed(2)));
    const prevStyle = committedStyleJson?.id === d.id ? committedStyleJson.style_json : d.style_json;
    committedStyleJson = null;
    const seq = ++mutationSeq;
    error.value = "";
    applyLocalStyle(d.id, nextStyle);
    const res = await patchDrawing(d.id, { style_json: nextStyle });
    if (seq !== mutationSeq) return;
    if (res.ok && res.body) {
      drawings.value = drawings.value.map((item) => (item.id === d.id ? res.body! : item));
      return;
    }
    console.error("Chart drawing opacity patch failed:", res.status);
    error.value = ERROR_TEXT.save;
    applyLocalStyle(d.id, prevStyle);
  }

  return { previewSelectedColor, setSelectedColor, previewSelectedOpacity, setSelectedOpacity };
}
