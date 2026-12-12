/**
 * @fileoverview Free 2D vertical panning on the main chart plot.
 * Uses a 2-phase hybrid model: 6px threshold -> measure pricePerPx -> rAF-coalesced setVisibleRange.
 */

import { watchEffect, type Ref, type ShallowRef } from "vue";
import type { ChartRenderApi } from "./useChartRender";

const PAN_THRESHOLD_PX = 6;

export interface ChartVerticalPanOptions {
  api: ShallowRef<ChartRenderApi | null>;
  el: Ref<HTMLDivElement | null>;
  tool: Ref<unknown>;
}

export function useChartVerticalPan({ api, el, tool }: ChartVerticalPanOptions): void {
  watchEffect((onCleanup) => {
    const container = el.value;
    const currentApi = api.value;
    if (!container || !currentApi) return;

    const { chart, series } = currentApi;
    let activePointerId: number | null = null;
    let startY = 0;
    let dragging = false;
    let startFrom = 0;
    let startTo = 0;
    let pricePerPx = 0;
    let pendingY: number | null = null;
    let rafId = 0;

    const flush = (): void => {
      rafId = 0;
      if (pendingY === null || !dragging) return;
      const deltaPrice = (pendingY - startY) * pricePerPx;
      pendingY = null;
      series.priceScale().setVisibleRange({ from: startFrom + deltaPrice, to: startTo + deltaPrice });
    };

    const onPointerDown = (e: PointerEvent): void => {
      if (e.button !== 0 || e.pointerType === "touch" || tool.value !== null) return;
      const hs = chart.options().handleScroll;
      if (hs === false || (typeof hs === "object" && hs.pressedMouseMove === false)) return;
      const paneH = chart.panes()[0]?.getHeight() ?? 0;
      const rect = container.getBoundingClientRect();
      if (paneH <= 0 || e.clientY - rect.top > paneH) return;
      activePointerId = e.pointerId;
      startY = e.clientY;
      dragging = false;
    };

    const onPointerMove = (e: PointerEvent): void => {
      if (e.pointerId !== activePointerId) return;
      if (!dragging) {
        if (Math.abs(e.clientY - startY) < PAN_THRESHOLD_PX) return;
        const paneH = chart.panes()[0]?.getHeight() ?? 0;
        const pTop = series.coordinateToPrice(0.25 * paneH);
        const pBot = series.coordinateToPrice(0.75 * paneH);
        const range = series.priceScale().getVisibleRange();
        if (pTop === null || pBot === null || !range || paneH <= 0) return;
        pricePerPx = (pTop - pBot) / (0.5 * paneH);
        if (!Number.isFinite(pricePerPx) || pricePerPx === 0) return;
        startFrom = range.from;
        startTo = range.to;
        dragging = true;
      }
      pendingY = e.clientY;
      if (!rafId) rafId = requestAnimationFrame(flush);
    };

    const onPointerEnd = (e: PointerEvent): void => {
      if (e.pointerId !== activePointerId) return;
      activePointerId = null;
      dragging = false;
      pendingY = null;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    container.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerEnd);
    window.addEventListener("pointercancel", onPointerEnd);

    onCleanup(() => {
      container.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
      if (rafId) cancelAnimationFrame(rafId);
    });
  });
}
