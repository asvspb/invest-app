/**
 * @fileoverview Chart drawings: load per ticker, create by clicks (2 or 3 points with a
 * live preview), select / delete, drag anchor handles. Stored in (time, price), so the
 * same set is shown on D/W/M/Y. Mutations go through api-client (HttpOnly session).
 */

import { computed, onMounted, onUnmounted, ref, watch, type ComputedRef, type Ref } from "vue";
import {
  DRAWING_TOOL_POINTS,
  type ChartDrawing, type ChartDrawingTool, type DrawingPoint,
} from "@shared/chart-geometry";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import { DrawingsPrimitive } from "./chart-primitives";
import { drawingColor, drawingOpacity } from "./chart-drawing-style";
import { useDrawingStyleActions } from "./chart-drawing-style-actions";
import { buildDrawingShapes, handleDrawingKey } from "./chart-drawing-preview";
import { createDrawingAutoScroll } from "./chart-drag-autoscroll";
import { buildDrawingCreateStyleJson } from "@shared/chart-settings-migrate";
import { useChartSettings } from "./useChartSettings";
import {
  ERROR_TEXT, allowNegativePrice, applyDrawingColors, createDrawing, deleteDrawing,
  fetchDrawings, inMainPlot, localPoint, patchDrawing, plotBounds, pointFromEvent,
} from "./chart-drawing-helpers";
import type { ChartRenderApi } from "./useChartRender";

export interface DrawingComposableInput {
  api: Ref<ChartRenderApi | null>;
  /** Chart container: pointer coordinates are taken relative to it (pane 0 is on top). */
  el: Ref<HTMLDivElement | null>;
  ticker: Ref<string>;
  barDates: ComputedRef<string[]>;
  /** Current bar step — the bucket of a bar (and the snapping) depends on it. */
  tf: Ref<ChartTimeframe>;
}

export function useChartDrawings({ api, el, ticker, barDates, tf }: DrawingComposableInput) {
  const chartSettings = useChartSettings();
  const primitive = new DrawingsPrimitive();
  const tool = ref<ChartDrawingTool | null>(null);
  const drawings = ref<ChartDrawing[]>([]), draft = ref<DrawingPoint[]>([]);
  const cursor = ref<DrawingPoint | null>(null);
  const selectedId = ref<string | null>(null);
  const error = ref("");
  let dragging: { id: string; index: number } | null = null;
  let savedPoints: DrawingPoint[] = [];

  const readDrawingColors = (): void => applyDrawingColors(primitive);

  function pointAt(x: number, y: number): DrawingPoint | null {
    return pointFromEvent(api.value, { x, y }, barDates.value, tf.value, allowNegativePrice(ticker.value));
  }

  function toPoint(event: PointerEvent): DrawingPoint | null {
    const local = localPoint(event, el.value);
    return local ? pointAt(local.x, local.y) : null;
  }

  /** Точка под указателем после автопрокрутки: двигает ручку или превью-курсор. */
  function applyAutoScrollPoint(x: number, y: number): void {
    const point = pointAt(x, y);
    if (!point) return;
    if (dragging) moveDraggedPoint(point);
    else if (tool.value && draft.value.length > 0) cursor.value = point;
  }

  const autoScroll = createDrawingAutoScroll({ api, el, barDates, tf, onPoint: applyAutoScrollPoint });
  const shapes = computed(() => buildDrawingShapes(drawings.value, tool.value, draft.value, cursor.value));

  const selectedDrawing = computed(() => drawings.value.find((item) => item.id === selectedId.value) ?? null);
  const selectedColor = computed(() => selectedDrawing.value ? drawingColor(selectedDrawing.value.style_json) : null);
  const selectedOpacity = computed(() => selectedDrawing.value ? drawingOpacity(selectedDrawing.value.style_json) : null);
  const selectedTool = computed(() => selectedDrawing.value?.tool_type ?? null);

  const styleActions = useDrawingStyleActions(drawings, selectedId, error);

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
    autoScroll.stop();
    draft.value = [];
    cursor.value = null;
    tool.value = null;
    if (error.value === ERROR_TEXT.place) error.value = ""; // подсказка «клик мимо» гаснет с инструментом
  }

  async function create(points: DrawingPoint[]): Promise<void> {
    const kind = tool.value;
    if (!kind) return;
    const currentTicker = ticker.value;
    error.value = "";
    resetInteraction();

    const style_json = buildDrawingCreateStyleJson(kind === "fib" ? "fib" : kind === "channel" ? "channel" : "trend", chartSettings.settings.value);
    const res = await createDrawing(ticker.value, kind, points, style_json);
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
    const local = localPoint(event, el.value);
    const point = local ? pointAt(local.x, local.y) : null;
    if (!kind || !local) return;
    if (!point) { error.value = ERROR_TEXT.place; return; } // цена ≤ 0 или вне шкалы дат
    const points = [...draft.value, point];
    if (points.length >= DRAWING_TOOL_POINTS[kind]) void create(points);
    else { draft.value = points; autoScroll.begin(local.x); }
  }

  /** Ends a drag without saving (pointercancel / Escape / unmount) and unlocks scrolling. */
  function cancelDrag(): void {
    const current = dragging;
    dragging = null;
    autoScroll.stop();
    setScrollLock(false);
    if (current) drawings.value = drawings.value.map((d) => (d.id === current.id ? { ...d, points: savedPoints } : d));
  }

  function setScrollLock(locked: boolean): void {
    api.value?.chart.applyOptions({ handleScroll: !locked, handleScale: !locked });
  }

  function moveDraggedPoint(point: DrawingPoint): void {
    const current = dragging;
    if (!current) return;
    drawings.value = drawings.value.map((d) =>
      d.id === current.id ? { ...d, points: d.points.map((p, i) => (i === current.index ? point : p)) } : d);
  }

  function startDrag(id: string, index: number, x: number): void {
    const drawing = drawings.value.find((d) => d.id === id);
    if (!drawing) return;
    dragging = { id, index };
    savedPoints = drawing.points;
    setScrollLock(true);
    autoScroll.begin(x);
  }

  /** Drawings live in the main plot: no points from the RS/OBV pane or the price scale. */
  const insidePlot = (x: number, y: number): boolean => inMainPlot(api.value, el.value, x, y);

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return; // right/middle button: browser menu, no drawing
    const box = el.value?.getBoundingClientRect();
    if (!box) return;
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    if (!insidePlot(x, y)) {
      if (tool.value) error.value = ERROR_TEXT.place;
      return;
    }
    if (tool.value) {
      place(event);
      return;
    }
    const handle = primitive.hitHandle(x, y);
    if (handle) {
      selectedId.value = handle.id;
      startDrag(handle.id, handle.index, x);
      return;
    }
    selectedId.value = primitive.hitShape(x, y);
  }

  function onPointerMove(event: PointerEvent): void {
    const box = el.value?.getBoundingClientRect();
    if (!box) return;
    const rawX = event.clientX - box.left;
    const rawY = event.clientY - box.top;
    if (dragging) {
      // Ручка не уходит в RS/OBV по вертикали, но у правого края не замирает:
      // за пределами плейта работает автопрокрутка, точка клампится в границы.
      autoScroll.update(rawX, rawY);
      const point = pointAt(rawX, rawY);
      if (!point) return;
      const bounds = plotBounds(api.value, el.value);
      if (bounds && rawY >= 0 && rawY <= bounds.height) moveDraggedPoint(point);
      return;
    }
    if (tool.value) {
      cursor.value = toPoint(event);
      if (draft.value.length > 0) autoScroll.update(rawX, rawY);
    }
  }

  async function onPointerUp(): Promise<void> {
    const current = dragging;
    if (!current) return;
    dragging = null;
    autoScroll.stop();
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
    handleDrawingKey(event, {
      active: hasActiveInteraction(),
      selected: selectedId.value !== null,
      onEscape: () => { cancelDrag(); resetInteraction(); selectedId.value = null; },
      onDelete: () => void removeSelected(),
    });
  }

  /** True while a tool, a selection or a drag is active — Escape belongs to drawings then. */
  function hasActiveInteraction(): boolean {
    return dragging !== null || tool.value !== null || selectedId.value !== null;
  }

  function syncPrimitive(): void {
    primitive.selectedId = selectedId.value;
    primitive.setShapes(shapes.value, allowNegativePrice(ticker.value));
  }

  watch(shapes, syncPrimitive);
  watch(selectedId, syncPrimitive);
  watch(barDates, (dates) => primitive.setBars(dates));
  watch(tf, (value) => primitive.setTimeframe(value), { immediate: true });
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

  return {
    tool, selectedId, selectedColor, selectedOpacity, selectedTool, error, draft, load, removeSelected,
    previewSelectedColor: styleActions.previewSelectedColor, setSelectedColor: styleActions.setSelectedColor,
    previewSelectedOpacity: styleActions.previewSelectedOpacity, setSelectedOpacity: styleActions.setSelectedOpacity,
    hasActiveInteraction,
    requestRedraw: () => primitive.requestRedraw(),
    applyDrawingTheme: readDrawingColors,
  };
}
