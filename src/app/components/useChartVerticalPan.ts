/**
 * @fileoverview First-gesture vertical pan for lightweight-charts v5 when autoScale is on.
 * Once autoScale becomes false, LWC handles native 2D panning on all subsequent gestures.
 */

import { watchEffect, type Ref, type ShallowRef } from "vue";
import { inMainPlot, localPoint } from "./chart-drawing-helpers";
import type { ChartRenderApi } from "./useChartRender";

const PAN_THRESHOLD_PX = 6;
const LWC_MANHATTAN_PX = 5;

function isPanBlocked(chart: ChartRenderApi["chart"], tool: Ref<unknown>): boolean {
  if (tool.value !== null) return true;
  const hs = chart.options().handleScroll;
  return hs === false || (typeof hs === "object" && hs.pressedMouseMove === false);
}

function measurePriceScale(chart: ChartRenderApi["chart"], series: ChartRenderApi["series"]) {
  const paneH = chart.panes()[0]?.getHeight() ?? 0;
  if (paneH <= 0) return null;
  const pTop = series.coordinateToPrice(0.25 * paneH);
  const pBot = series.coordinateToPrice(0.75 * paneH);
  const range = series.priceScale().getVisibleRange();
  if (pTop === null || pBot === null || !range) return null;
  const pricePerPx = (pTop - pBot) / (0.5 * paneH);
  return Number.isFinite(pricePerPx) && pricePerPx !== 0 ? { range, pricePerPx } : null;
}

export function useChartVerticalPan(opts: {
  api: ShallowRef<ChartRenderApi | null>;
  el: Ref<HTMLDivElement | null>;
  tool: Ref<unknown>;
}): void {
  const { api, el, tool } = opts;

  watchEffect((onCleanup) => {
    const currentApi = api.value;
    const container = el.value;
    if (!currentApi || !container) return;
    const { chart, series } = currentApi;

    let activePointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    let lwcCancelClick = false;
    let lwcFirstPos: { x: number; y: number } | null = null;
    let lwcScrolling = false;
    let dragging = false;
    let anchorY = 0;
    let startRange: { from: number; to: number } | null = null;
    let pricePerPx = 0;
    let pendingY: number | null = null;
    let rafId = 0;

    const reset = (): void => {
      activePointerId = null;
      lwcCancelClick = false;
      lwcFirstPos = null;
      lwcScrolling = false;
      dragging = false;
      startRange = null;
      pendingY = null;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    };

    const flush = (): void => {
      rafId = 0;
      if (pendingY === null || !dragging || isPanBlocked(chart, tool)) { reset(); return; }
      if (startRange === null) {
        if (!series.priceScale().options().autoScale) { reset(); return; }
        const measured = measurePriceScale(chart, series);
        if (!measured) { reset(); return; }
        startRange = measured.range;
        pricePerPx = measured.pricePerPx;
      }
      const deltaPrice = (pendingY - anchorY) * pricePerPx;
      pendingY = null;
      series.priceScale().setVisibleRange({
        from: startRange.from + deltaPrice,
        to: startRange.to + deltaPrice,
      });
    };

    const onPointerDown = (e: PointerEvent): void => {
      if (e.button !== 0 || !e.isPrimary || e.pointerType !== "mouse") return;
      if (isPanBlocked(chart, tool)) return;
      if (!series.priceScale().options().autoScale) return;
      const pt = localPoint(e, container);
      if (!pt || !inMainPlot(currentApi, container, pt.x, pt.y)) return;
      reset();
      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent): void => {
      if (e.pointerId !== activePointerId) return;
      if (isPanBlocked(chart, tool)) { reset(); return; }
      if (!lwcCancelClick) {
        if (Math.abs(e.clientX - startX) + Math.abs(e.clientY - startY) < LWC_MANHATTAN_PX) return;
        lwcCancelClick = true;
      }
      if (!lwcScrolling) {
        if (lwcFirstPos === null) { lwcFirstPos = { x: e.clientX, y: e.clientY }; return; }
        if (e.clientX === lwcFirstPos.x && e.clientY === lwcFirstPos.y) return;
        lwcScrolling = true;
      }
      if (!dragging) {
        if (Math.abs(e.clientY - startY) < PAN_THRESHOLD_PX) return;
        dragging = true;
        anchorY = e.clientY;
      }
      pendingY = e.clientY;
      if (!rafId) rafId = requestAnimationFrame(flush);
    };

    const onPointerEnd = (e: PointerEvent): void => {
      if (e.pointerId === activePointerId) reset();
    };

    container.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerEnd);
    window.addEventListener("pointercancel", onPointerEnd);
    window.addEventListener("blur", reset);
    onCleanup(() => {
      container.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
      window.removeEventListener("blur", reset);
      reset();
    });
  });
}
