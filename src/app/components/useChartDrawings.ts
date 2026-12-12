/**
 * @fileoverview Chart drawings: load per ticker, create by clicks (2 or 3 points with a
 * live preview), select / delete, drag anchor handles. Stored in (time, price), so the
 * same set is shown on D/W/M/Y. Mutations go through api-client (HttpOnly session).
 */

import { computed, onMounted, onUnmounted, ref, watch, type ComputedRef, type Ref } from "vue";
import {
  DRAWING_TOOL_POINTS, parseDrawingColor, parseDrawingOpacity,
  type ChartDrawing, type ChartDrawingTool, type DrawingPoint,
} from "@shared/chart-geometry";
import { DrawingsPrimitive } from "./chart-primitives";
import {
  ERROR_TEXT, applyDrawingColors, createDrawing, deleteDrawing,
  fetchDrawings, inMainPlot, localPoint, patchDrawing, pointFromEvent,
} from "./chart-drawing-helpers";
import type { ChartRenderApi } from "./useChartRender";
const BLOCKED_KEYS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

export interface DrawingComposableInput {
  api: Ref<ChartRenderApi | null>;
  /** Chart container: pointer coordinates are taken relative to it (pane 0 is on top). */
  el: Ref<HTMLDivElement | null>;
  ticker: Ref<string>;
  barDates: ComputedRef<string[]>;
}

export function useChartDrawings({ api, el, ticker, barDates }: DrawingComposableInput) {
  const primitive = new DrawingsPrimitive();
  const tool = ref<ChartDrawingTool | null>(null);
  const drawings = ref<ChartDrawing[]>([]);
  const draft = ref<DrawingPoint[]>([]);
  const cursor = ref<DrawingPoint | null>(null);
  const selectedId = ref<string | null>(null);
  const error = ref("");
  let dragging: { id: string; index: number } | null = null;
  let savedPoints: DrawingPoint[] = [];
  let colorSeq = 0;
  let committedStyleJson: { id: string; style_json: string | null } | null = null;

  const readDrawingColors = (): void => applyDrawingColors(primitive);

  function toPoint(event: PointerEvent): DrawingPoint | null {
    const local = localPoint(event, el.value);
    return local ? pointFromEvent(api.value, local, barDates.value) : null;
  }

  /** Saved drawings + the live preview of the shape being created (id ""). */
  const shapes = computed(() => {
    const list = drawings.value.map((d) => ({
      id: d.id, tool: d.tool_type, points: d.points, color: parseDrawingColor(d.style_json), fillOpacity: parseDrawingOpacity(d.style_json),
    }));
    if (!tool.value || draft.value.length === 0) return list;
    const arity = DRAWING_TOOL_POINTS[tool.value];
    const points = cursor.value ? [...draft.value, cursor.value].slice(0, arity) : draft.value;
    return [...list, { id: "", tool: tool.value, points, preview: true }];
  });

  const selectedDrawing = computed(() => drawings.value.find((item) => item.id === selectedId.value) ?? null);
  const selectedColor = computed(() => selectedDrawing.value ? parseDrawingColor(selectedDrawing.value.style_json) : null);
  const selectedOpacity = computed(() => selectedDrawing.value ? parseDrawingOpacity(selectedDrawing.value.style_json) : null);
  const selectedTool = computed(() => selectedDrawing.value?.tool_type ?? null);

  function applyLocalStyle(id: string, styleJson: string | null): void {
    drawings.value = drawings.value.map((d) => (d.id === id ? { ...d, style_json: styleJson } : d));
  }

  function previewSelectedColor(color: string | null): void {
    const id = selectedId.value;
    if (!id) return;
    if (committedStyleJson?.id !== id) {
      committedStyleJson = { id, style_json: drawings.value.find((d) => d.id === id)?.style_json ?? null };
    }
    applyLocalStyle(id, color ? JSON.stringify({ color }) : null);
  }

  async function setSelectedColor(color: string | null): Promise<void> {
    const id = selectedId.value;
    const current = id ? drawings.value.find((d) => d.id === id) : undefined;
    if (!id || !current) return;
    const prevStyle = committedStyleJson?.id === id ? committedStyleJson.style_json : current.style_json;
    const nextStyle = color ? JSON.stringify({ color }) : null;
    committedStyleJson = null;
    const seq = ++colorSeq;
    error.value = "";
    applyLocalStyle(id, nextStyle);
    const res = await patchDrawing(id, { style_json: nextStyle });
    if (seq !== colorSeq) return;
    if (res.ok && res.body) {
      drawings.value = drawings.value.map((d) => (d.id === id ? res.body! : d));
      return;
    }
    console.error("Chart drawing color patch failed:", res.status);
    error.value = ERROR_TEXT.save;
    applyLocalStyle(id, prevStyle);
  }

  async function load(): Promise<void> {
    error.value = "";
    const current = ticker.value;
    const res = await fetchDrawings(current);
    if (current !== ticker.value) return; // superseded
    if (!res.ok || !res.body) {
      console.error("Chart drawings load failed:", res.status);
      error.value = ERROR_TEXT.load;
      return;
    }
    drawings.value = res.body.drawings;
  }

  function resetInteraction(): void {
    draft.value = [];
    cursor.value = null;
    tool.value = null;
  }

  async function create(points: DrawingPoint[]): Promise<void> {
    const kind = tool.value;
    if (!kind) return;
    const currentTicker = ticker.value;
    error.value = "";
    resetInteraction();
    const res = await createDrawing(ticker.value, kind, points);
    if (!res.ok || !res.body) {
      console.error("Chart drawing create failed:", res.status);
      error.value = ERROR_TEXT.save;
      return;
    }
    if (currentTicker !== ticker.value) return; // the user switched the ticker meanwhile
    drawings.value = [...drawings.value, res.body];
    selectedId.value = res.body.id;
  }

  function place(event: PointerEvent): void {
    const kind = tool.value;
    if (!kind) return;
    const point = toPoint(event);
    if (!point) return;
    const points = [...draft.value, point];
    if (points.length >= DRAWING_TOOL_POINTS[kind]) void create(points);
    else draft.value = points;
  }

  /** Ends a drag without saving (pointercancel / Escape / unmount) and unlocks scrolling. */
  function cancelDrag(): void {
    const current = dragging;
    dragging = null;
    setScrollLock(false);
    if (current) {
      drawings.value = drawings.value.map((d) =>
        d.id === current.id ? { ...d, points: savedPoints } : d);
    }
  }

  function setScrollLock(locked: boolean): void {
    api.value?.chart.applyOptions({ handleScroll: !locked, handleScale: !locked });
  }

  function startDrag(id: string, index: number): void {
    const drawing = drawings.value.find((d) => d.id === id);
    if (!drawing) return;
    dragging = { id, index };
    savedPoints = drawing.points;
    setScrollLock(true);
  }

  /** Drawings live in the main plot: no points from the RS/OBV pane or the price scale. */
  const insidePlot = (x: number, y: number): boolean => inMainPlot(api.value, el.value, x, y);

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return; // right/middle button: browser menu, no drawing
    const box = el.value?.getBoundingClientRect();
    if (!box) return;
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    if (!insidePlot(x, y)) return;
    if (tool.value) {
      place(event);
      return;
    }
    const handle = primitive.hitHandle(x, y);
    if (handle) {
      selectedId.value = handle.id;
      startDrag(handle.id, handle.index);
      return;
    }
    selectedId.value = primitive.hitShape(x, y);
  }

  function onPointerMove(event: PointerEvent): void {
    const point = toPoint(event);
    if (tool.value) cursor.value = point;
    const current = dragging;
    if (!current || !point) return;
    // A drag must not pull the anchor into the RS/OBV pane.
    if (el.value && !insidePlot(event.clientX - el.value.getBoundingClientRect().left,
      event.clientY - el.value.getBoundingClientRect().top)) return;
    drawings.value = drawings.value.map((d) =>
      d.id === current.id ? { ...d, points: d.points.map((p, i) => (i === current.index ? point : p)) } : d);
  }

  async function onPointerUp(): Promise<void> {
    const current = dragging;
    if (!current) return;
    dragging = null;
    setScrollLock(false);
    error.value = "";
    const drawing = drawings.value.find((d) => d.id === current.id);
    if (!drawing) return;
    const res = await patchDrawing(current.id, { points: drawing.points });
    if (res.ok && res.body) {
      const updated: ChartDrawing = res.body;
      drawings.value = drawings.value.map((d) => (d.id === current.id ? updated : d));
      return;
    }
    console.error("Chart drawing patch failed:", res.status);
    error.value = ERROR_TEXT.save;
    drawings.value = drawings.value.map((d) => (d.id === current.id ? { ...d, points: savedPoints } : d));
  }

  async function removeSelected(): Promise<void> {
    const id = selectedId.value;
    if (!id) return;
    error.value = "";
    const res = await deleteDrawing(id);
    if (!res.ok && res.status !== 404) {
      console.error("Chart drawing delete failed:", res.status);
      error.value = ERROR_TEXT.save;
      return;
    }
    drawings.value = drawings.value.filter((d) => d.id !== id);
    selectedId.value = null;
  }

  function onKeydown(event: KeyboardEvent): void {
    if (BLOCKED_KEYS.has((document.activeElement?.tagName ?? ""))) return;
    if (event.key === "Escape") {
      if (!hasActiveInteraction()) return; // let the next handler act (e.g. exit fullscreen)
      event.stopImmediatePropagation();
      cancelDrag();
      resetInteraction();
      selectedId.value = null;
    } else if ((event.key === "Delete" || event.key === "Backspace") && selectedId.value) {
      event.preventDefault();
      void removeSelected();
    }
  }

  /** True while a tool, a selection or a drag is active — Escape belongs to drawings then. */
  function hasActiveInteraction(): boolean {
    return dragging !== null || tool.value !== null || selectedId.value !== null;
  }

  function syncPrimitive(): void {
    primitive.selectedId = selectedId.value;
    primitive.setShapes(shapes.value);
  }

  watch(shapes, syncPrimitive);
  watch(selectedId, syncPrimitive);
  watch(barDates, (dates) => primitive.setBars(dates));
  watch(ticker, () => {
    resetInteraction();
    selectedId.value = null;
    drawings.value = [];
    void load();
  });
  watch(api, (current) => {
    if (current) current.series.attachPrimitive(primitive);
    primitive.setBars(barDates.value);
    syncPrimitive();
  });

  onMounted(() => {
    readDrawingColors();
    el.value?.addEventListener("pointerdown", onPointerDown, true);
    el.value?.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", cancelDrag, true);
    window.addEventListener("keydown", onKeydown);
    void load();
  });
  onUnmounted(() => {
    el.value?.removeEventListener("pointerdown", onPointerDown, true);
    el.value?.removeEventListener("pointermove", onPointerMove, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("pointercancel", cancelDrag, true);
    window.removeEventListener("keydown", onKeydown);
    cancelDrag();
    api.value?.series.detachPrimitive(primitive);
  });

  function previewSelectedOpacity(opacity: number): void {
    const d = selectedDrawing.value;
    if (!d) return;
    if (!committedStyleJson) committedStyleJson = { id: d.id, style_json: d.style_json };
    const c = parseDrawingColor(d.style_json);
    applyLocalStyle(d.id, JSON.stringify({ ...(c ? { color: c } : {}), fillOpacity: Number(opacity.toFixed(2)) }));
  }

  async function setSelectedOpacity(opacity: number): Promise<void> {
    const d = selectedDrawing.value;
    if (!d) return;
    const c = parseDrawingColor(d.style_json);
    const nextStyle = JSON.stringify({ ...(c ? { color: c } : {}), fillOpacity: Number(opacity.toFixed(2)) });
    const prevStyle = committedStyleJson?.id === d.id ? committedStyleJson.style_json : d.style_json;
    committedStyleJson = null;
    applyLocalStyle(d.id, nextStyle);
    const res = await patchDrawing(d.id, { style_json: nextStyle });
    if (!res.ok) { applyLocalStyle(d.id, prevStyle); error.value = ERROR_TEXT.save; }
  }

  return {
    tool, selectedId, selectedColor, selectedOpacity, selectedTool, error, draft, load, removeSelected,
    previewSelectedColor, setSelectedColor, previewSelectedOpacity, setSelectedOpacity, hasActiveInteraction,
    requestRedraw: () => primitive.requestRedraw(),
    applyDrawingTheme: readDrawingColors,
  };
}
