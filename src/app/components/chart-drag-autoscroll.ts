/**
 * @fileoverview Краевая автопрокрутка при перетаскивании ручки / ведении точки
 * фигуры: у края плейта график плавно едет вправо (пан, затем зум-аут) до
 * горизонта проекции `MAX_PROJECTION_DAYS`. Чистый расчёт шага — без DOM.
 */

/** Зона у края, в которой включается прокрутка (px). */
export const EDGE_ZONE_PX = 36;
/** Анти-рывок: если ручка уже у края, начало — только после сдвига на 4 px. */
export const START_HYSTERESIS_PX = 4;
/** Скорость: доля видимого диапазона за кадр при максимальной интенсивности. */
export const SCROLL_SPEED_PER_FRAME = 0.015;
const MAX_DT_MS = 50;
const FRAME_MS = 16.67;
/** Сколько правых баров данных оставляем на экране при зуме-ауте вправо. */
const MIN_LEFT_DATA_BARS = 2;

export interface AutoScrollInput {
  pointerX: number;
  startX: number;
  plotWidth: number;
  from: number;
  to: number;
  firstIdx: number;
  lastIdx: number;
  maxHorizonBars: number;
  dtMs: number;
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

/** Один кадр прокрутки: новый логический диапазон или null (сдвига нет). */
export function computeAutoScrollStep(input: AutoScrollInput): { from: number; to: number } | null {
  const { pointerX, startX, plotWidth, from, to, firstIdx, lastIdx, maxHorizonBars, dtMs } = input;
  const visibleSpan = to - from;
  if (visibleSpan <= 0 || plotWidth <= EDGE_ZONE_PX * 2) return null;
  const dtFactor = clamp(dtMs, 1, MAX_DT_MS) / FRAME_MS;
  if (pointerX > plotWidth - EDGE_ZONE_PX) {
    if (startX > plotWidth - EDGE_ZONE_PX && pointerX <= startX + START_HYSTERESIS_PX) return null;
    const intensity = clamp((pointerX - (plotWidth - EDGE_ZONE_PX)) / EDGE_ZONE_PX, 0, 2);
    const shift = visibleSpan * SCROLL_SPEED_PER_FRAME * intensity * dtFactor;
    const maxTo = lastIdx + maxHorizonBars;
    if (to >= maxTo - 1e-6) return null;
    const nextTo = Math.min(maxTo, to + shift);
    const maxFrom = Math.max(firstIdx, lastIdx - MIN_LEFT_DATA_BARS);
    // Фаза 1 — чистый пан; фаза 2 — упор в предел LWC, дальше зум-аут вправо.
    if (from + shift <= maxFrom) return { from: from + shift, to: nextTo };
    return { from: Math.min(from, maxFrom), to: nextTo };
  }
  if (pointerX < EDGE_ZONE_PX) {
    if (startX < EDGE_ZONE_PX && pointerX >= startX - START_HYSTERESIS_PX) return null;
    const intensity = clamp((EDGE_ZONE_PX - pointerX) / EDGE_ZONE_PX, 0, 2);
    const shift = visibleSpan * SCROLL_SPEED_PER_FRAME * intensity * dtFactor;
    if (from <= firstIdx + 1e-6) return null;
    const delta = Math.min(shift, from - firstIdx);
    return { from: from - delta, to: to - delta };
  }
  return null;
}

import type { Ref, ComputedRef } from "vue";
import { MAX_PROJECTION_DAYS, calendarStepDays } from "@shared/chart-drawings-projection";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import { plotBounds } from "./chart-drawing-helpers";
import type { ChartRenderApi } from "./useChartRender";
import type { Time } from "lightweight-charts";

/** Минимальный порт шкалы LWC, нужный контроллеру. */
export interface AutoScrollScalePort {
  getVisibleLogicalRange(): { from: number; to: number } | null;
  setVisibleLogicalRange(range: { from: number; to: number }): void;
}

export interface DragAutoScrollDeps {
  scale(): AutoScrollScalePort | null;
  bounds(): { width: number; height: number } | null;
  indices(): { firstIdx: number; lastIdx: number } | null;
  maxHorizonBars(): number;
  /** Точка под указателем после сдвига шкалы (координаты, клампленные в плейт). */
  onTick(x: number, y: number): void;
}

export interface DragAutoScroll {
  begin(startX: number): void;
  update(rawX: number, rawY: number): void;
  stop(): void;
  readonly active: boolean;
}

/** Контроллер: rAF-цикл, читающий диапазон и двигающий шкалу до достижения края. */
export function createDragAutoScroll(deps: DragAutoScrollDeps): DragAutoScroll {
  let active = false;
  let started = false;
  let startX = 0;
  let lastX = 0;
  let lastY = 0;
  let rafId: number | null = null;
  let lastTs = 0;

  function frame(ts: number): void {
    rafId = null;
    if (!active) return;
    const scale = deps.scale();
    const bounds = deps.bounds();
    const range = scale?.getVisibleLogicalRange() ?? null;
    const idx = deps.indices();
    if (scale && bounds && range && idx) {
      const step = computeAutoScrollStep({
        pointerX: lastX, startX, plotWidth: bounds.width, from: range.from, to: range.to,
        firstIdx: idx.firstIdx, lastIdx: idx.lastIdx, maxHorizonBars: deps.maxHorizonBars(),
        dtMs: lastTs > 0 ? ts - lastTs : FRAME_MS,
      });
      if (step) {
        scale.setVisibleLogicalRange(step);
        deps.onTick(clamp(lastX, 0, bounds.width), clamp(lastY, 0, bounds.height));
      }
    }
    lastTs = ts;
    rafId = requestAnimationFrame(frame);
  }

  return {
    get active() { return active; },
    begin(x: number): void {
      active = true;
      started = true;
      startX = x;
      lastX = x;
      lastTs = 0;
      if (rafId === null) rafId = requestAnimationFrame(frame);
    },
    update(rawX: number, rawY: number): void {
      if (!started) return;
      lastX = rawX;
      lastY = rawY;
    },
    stop(): void {
      active = false;
      started = false;
      if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
    },
  };
}

/** Обвязка для «Графика»: диапазон/границы/индексы берутся из api и барах. */
export function createDrawingAutoScroll(input: {
  api: Ref<ChartRenderApi | null>;
  el: Ref<HTMLDivElement | null>;
  barDates: ComputedRef<string[]>;
  tf: Ref<ChartTimeframe>;
  onPoint(x: number, y: number): void;
}): DragAutoScroll {
  const { api, el, barDates, tf, onPoint } = input;
  return createDragAutoScroll({
    scale: () => api.value?.chart.timeScale() ?? null,
    bounds: () => plotBounds(api.value, el.value),
    indices: () => {
      const sc = api.value?.chart.timeScale();
      const dates = barDates.value;
      if (!sc || dates.length === 0) return null;
      return {
        firstIdx: sc.timeToIndex(dates[0] as Time, true) ?? 0,
        lastIdx: sc.timeToIndex(dates[dates.length - 1] as Time, true) ?? dates.length - 1,
      };
    },
    maxHorizonBars: () => Math.max(1, Math.ceil(MAX_PROJECTION_DAYS / Math.max(1, calendarStepDays(barDates.value, tf.value)))),
    onTick: onPoint,
  });
}
