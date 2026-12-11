/**
 * @fileoverview Chart drawings: load per ticker, create by clicks (2 or 3 points with a
 * live preview), select / delete, drag anchor handles. Stored in (time, price), so the
 * same set is shown on D/W/M/Y. Mutations go through api-client (HttpOnly session).
 */

import { computed, onMounted, onUnmounted, ref, watch, type ComputedRef, type Ref } from "vue";
import { apiFetchRaw } from "../api-client";
import {
  DRAWING_TOOL_POINTS,
  logicalToDate,
  type ChartDrawing,
  type ChartDrawingTool,
  type DrawingPoint,
} from "@shared/chart-geometry";
import { readToken } from "./chart-theme";
import { DrawingsPrimitive } from "./chart-primitives";
import type { ChartRenderApi } from "./useChartRender";

const ERROR_TEXT = {
  load: "не удалось загрузить разметку",
  save: "не удалось сохранить разметку — нужен доступ на запись",
} as const;
const TOKENS = {
  line: "--color-fetch",
  handle: "--color-warning",
  text: "--color-text-muted",
  fillRgb: "--color-fetch-rgb",
};
const FILL_ALPHA = 0.12;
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

  const readDrawingColors = (): void => {
    primitive.colors = {
      line: readToken(TOKENS.line),
      selected: readToken(TOKENS.handle),
      handle: readToken(TOKENS.handle),
      text: readToken(TOKENS.text),
      fill: `rgba(${readToken(TOKENS.fillRgb)}, ${FILL_ALPHA})`,
    };
    primitive.requestRedraw();
  };

  function toPoint(event: PointerEvent): DrawingPoint | null {
    const current = api.value;
    const box = el.value?.getBoundingClientRect();
    if (!current || !box) return null;
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    const logical = current.chart.timeScale().coordinateToLogical(x);
    const price = current.series.coordinateToPrice(y);
    if (logical === null || price === null || price <= 0) return null;
    const time = logicalToDate(barDates.value, logical);
    return time ? { time, price } : null;
  }

  /** Saved drawings + the live preview of the shape being created (id ""). */
  const shapes = computed(() => {
    const list = drawings.value.map((d) => ({ id: d.id, tool: d.tool_type, points: d.points }));
    if (!tool.value || draft.value.length === 0) return list;
    const arity = DRAWING_TOOL_POINTS[tool.value];
    const points = cursor.value ? [...draft.value, cursor.value].slice(0, arity) : draft.value;
    return [...list, { id: "", tool: tool.value, points, preview: true }];
  });

  async function load(): Promise<void> {
    error.value = "";
    const current = ticker.value;
    const res = await apiFetchRaw<{ drawings: ChartDrawing[] }>(
      `/api/chart/drawings?ticker=${encodeURIComponent(current)}`);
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
    const res = await apiFetchRaw<ChartDrawing>("/api/chart/drawings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticker: ticker.value, tool_type: kind, points }),
    });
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

  /** Drawings live in pane 0 only: a click in the RS/OBV pane must not place a point. */
  function inMainPane(y: number): boolean {
    const pane = api.value?.chart.panes()[0]?.getHTMLElement();
    return y >= 0 && y <= (pane?.getBoundingClientRect().height ?? 0);
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return; // right/middle button: browser menu, no drawing
    const box = el.value?.getBoundingClientRect();
    if (!box) return;
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    if (!inMainPane(y)) return;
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
    if (el.value && !inMainPane(event.clientY - el.value.getBoundingClientRect().top)) return;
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
    const res = await apiFetchRaw<ChartDrawing>(`/api/chart/drawings/${current.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ points: drawing.points }),
    });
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
    const res = await apiFetchRaw<null>(`/api/chart/drawings/${id}`, { method: "DELETE" });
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
      cancelDrag();
      resetInteraction();
      selectedId.value = null;
    } else if ((event.key === "Delete" || event.key === "Backspace") && selectedId.value) {
      event.preventDefault();
      void removeSelected();
    }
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

  return { tool, selectedId, error, load, removeSelected, applyDrawingTheme: readDrawingColors };
}
