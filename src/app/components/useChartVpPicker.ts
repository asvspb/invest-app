/**
 * @fileoverview Интерактивный FRVP-пикер: 2 клика на pane 0 (ЛКМ) задают
 * диапазон дат, live-линия через pendingDates примитива, Escape отменяет до
 * выхода из fullscreen, «Зафиксировать видимый» и пресеты по последнему бару.
 * Изоляция: ПКМ и клики по нижним панелям игнорируются.
 */

import { onUnmounted, ref, watch, type Ref, type ShallowRef } from "vue";
import type { MouseEventParams, Time } from "lightweight-charts";
import type { VpFixedRange } from "@shared/chart-settings-vp";
import type { Candle } from "@shared/indicators";
import { VP_EVENTS } from "./chart-vp-events";
import type { ChartRenderApi } from "./useChartRender";

const PICKING_CLASS = "vp-picking";

export interface UseChartVpPickerInput {
  api: ShallowRef<ChartRenderApi | null>;
  el: Ref<HTMLDivElement | null>;
  candles: Ref<Candle[]>;
  commit(range: VpFixedRange): void;
}

export interface UseChartVpPickerResult {
  picking: Ref<boolean>;
  pendingDates: Ref<string[]>;
  startPick(): void;
  cancelPick(): void;
  commitVisible(): void;
}

function pad2(n: number): string { return String(n).padStart(2, "0"); }

function timeToIso(time: Time | undefined): string | null {
  if (time === undefined) return null;
  if (typeof time === "string") return time.length >= 10 ? time.slice(0, 10) : null;
  if (typeof time === "number") return new Date(time * 1000).toISOString().slice(0, 10);
  if (typeof time === "object" && "year" in time) {
    return `${time.year}-${pad2(time.month)}-${pad2(time.day)}`;
  }
  return null;
}

export function useChartVpPicker(input: UseChartVpPickerInput): UseChartVpPickerResult {
  const picking = ref(false);
  const pendingDates = ref<string[]>([]);
  let bound: ChartRenderApi["chart"] | null = null;

  function setCursor(on: boolean): void {
    const el = input.el.value;
    if (!el) return;
    el.classList.toggle(PICKING_CLASS, on);
  }

  function cancelPick(): void {
    picking.value = false;
    pendingDates.value = [];
    setCursor(false);
  }

  function onChartClick(param: MouseEventParams<Time>): void {
    if (!picking.value) return;
    const source = param.sourceEvent as { button?: number } | undefined;
    if (source && typeof source.button === "number" && source.button !== 0) return;
    const paneIndex = (param as { paneIndex?: number }).paneIndex;
    if (paneIndex !== undefined && paneIndex !== 0) return;
    if (!param.point || !param.time) return;
    const iso = timeToIso(param.time);
    if (!iso) return;
    const first = pendingDates.value[0];
    if (!first) { pendingDates.value = [iso]; return; }
    const range: VpFixedRange = first <= iso ? { fromDate: first, toDate: iso } : { fromDate: iso, toDate: first };
    pendingDates.value = [];
    picking.value = false;
    setCursor(false);
    input.commit(range);
  }

  function bindChart(next: ChartRenderApi["chart"] | null): void {
    if (bound) bound.unsubscribeClick(onChartClick);
    bound = next;
    if (bound) bound.subscribeClick(onChartClick);
  }

  watch(input.api, (val) => {
    bindChart(val?.chart ?? null);
    if (!val) cancelPick();
  }, { immediate: true });
  watch(input.el, (el) => { if (el && picking.value) el.classList.add(PICKING_CLASS); });

  function startPick(): void {
    if (!input.api.value) return;
    picking.value = true;
    pendingDates.value = [];
    setCursor(true);
  }

  function commitVisible(): void {
    const apiVal = input.api.value;
    const all = input.candles.value;
    if (!apiVal || all.length === 0) return;
    const range = apiVal.chart.timeScale().getVisibleLogicalRange();
    if (!range) return;
    const start = Math.max(0, Math.floor(range.from));
    const end = Math.min(all.length - 1, Math.ceil(range.to));
    const from = all[start]?.date;
    const to = all[end]?.date;
    if (!from || !to) return;
    cancelPick();
    input.commit(from <= to ? { fromDate: from, toDate: to } : { fromDate: to, toDate: from });
  }

  function applyPreset(months: number): void {
    const all = input.candles.value;
    const last = all[all.length - 1]?.date;
    const first = all[0]?.date;
    if (!last || !first) return;
    const target = new Date(`${last}T00:00:00Z`);
    target.setUTCMonth(target.getUTCMonth() - months);
    const iso = target.toISOString().slice(0, 10);
    cancelPick();
    input.commit({ fromDate: iso < first ? first : iso, toDate: last });
  }

  const onPickEvent = (): void => startPick();
  const onPickVisible = (): void => commitVisible();
  function onPresetEvent(event: Event): void {
    const months = (event as CustomEvent<{ months?: number }>).detail?.months;
    if (typeof months === "number" && Number.isFinite(months) && months > 0) applyPreset(months);
  }

  /** Escape отменяет выбор раньше выхода из fullscreen (capture + stopImmediatePropagation). */
  function onKeydownCapture(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !picking.value) return;
    event.stopImmediatePropagation();
    cancelPick();
  }

  if (typeof window !== "undefined") {
    window.addEventListener(VP_EVENTS.PICK, onPickEvent);
    window.addEventListener(VP_EVENTS.PICK_VISIBLE, onPickVisible);
    window.addEventListener(VP_EVENTS.PRESET, onPresetEvent);
    window.addEventListener("keydown", onKeydownCapture, true);
  }
  onUnmounted(() => {
    bindChart(null);
    setCursor(false);
    if (typeof window !== "undefined") {
      window.removeEventListener(VP_EVENTS.PICK, onPickEvent);
      window.removeEventListener(VP_EVENTS.PICK_VISIBLE, onPickVisible);
      window.removeEventListener(VP_EVENTS.PRESET, onPresetEvent);
      window.removeEventListener("keydown", onKeydownCapture, true);
    }
  });

  return { picking, pendingDates, startPick, cancelPick, commitVisible };
}
