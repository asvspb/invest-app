/**
 * @fileoverview Композабл слоя событий на «Графике» (ТЗ-2 §4.2.2): загрузка
 * `/api/calendar/ticker/:ticker`, attach/detach CalendarEventPrimitive к основному
 * ряду через api.value (0 строк в useChartRender.ts). Настройки — секция calendar
 * «Центра настроек»; тема — CSS-токены, перечитываются на `theme:changed`.
 */

import { computed, onMounted, onUnmounted, ref, watch, type Ref } from "vue";
import type { ISeriesPrimitive, Time } from "lightweight-charts";
import type { CalendarEvent } from "@shared/calendar-types";
import { calendarFromDateIso, DEFAULT_CALENDAR_HISTORY_MONTHS } from "@shared/chart-settings-calendar";
import { moscowTodayIso } from "@shared/calendar-core";
import { useChartSettings } from "./useChartSettings";
import { apiFetchRaw } from "../api-client";
import {
  CalendarEventPrimitive, visibleCalendarEvents,
  type CalendarPrimitiveColors,
} from "./chart-calendar-primitive";
import type { ChartRenderApi } from "./useChartRender";

const REQUEST_TIMEOUT_MS = 20_000;
const THEME_EVENT = "theme:changed";

interface TickerCalendarBody {
  events?: CalendarEvent[];
}

function cssVar(name: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value === "" ? fallback : value;
}

/** Цвета из токенов темы; перечитываются на `theme:changed`. */
export function calendarThemeColors(): CalendarPrimitiveColors {
  return {
    line: cssVar("--color-text-muted", "#64748b"),
    chipText: "#fff",
    cbr: cssVar("--color-danger", "#dc2626"),
    dividend: cssVar("--color-success", "#15803d"),
    legislation: cssVar("--color-warning", "#b45309"),
    moex: cssVar("--color-primary", "#2563eb"),
  };
}

export function useChartCalendar(
  api: Ref<ChartRenderApi | null>,
  ticker: Ref<string>,
): { primitive: CalendarEventPrimitive } {
  const primitive = new CalendarEventPrimitive();
  const { settings } = useChartSettings();
  const events = ref<CalendarEvent[]>([]);
  let attachedTo: { attachPrimitive: (p: ISeriesPrimitive<Time>) => void;
    detachPrimitive: (p: ISeriesPrimitive<Time>) => void } | null = null;

  const state = computed(() => ({
    events: visibleCalendarEvents(events.value, settings.value.calendar?.showAll ?? false),
    colors: calendarThemeColors(),
    showAll: settings.value.calendar?.showAll ?? false,
  }));

  /** Единая точка attach/detach: смена ряда (свечи↔линия) и тумблера — без дублей. */
  function applyAttachment(): void {
    const series = api.value?.series ?? null;
    const enabled = settings.value.calendar?.enabled !== false;
    if (attachedTo !== null && attachedTo !== series) {
      attachedTo.detachPrimitive(primitive);
      attachedTo = null;
    }
    if (series !== null && !enabled && attachedTo === series) {
      series.detachPrimitive(primitive);
      attachedTo = null;
    } else if (series !== null && enabled && attachedTo === null) {
      series.attachPrimitive(primitive);
      attachedTo = series;
    }
    primitive.requestUpdate();
  }

  const historyMonths = computed(
    () => settings.value.calendar?.historyMonths ?? DEFAULT_CALENDAR_HISTORY_MONTHS,
  );

  let lastLoadedTicker = "";

  async function loadEvents(): Promise<void> {
    const currentTicker = ticker.value;
    const currentMonths = historyMonths.value;
    if (currentTicker === "") {
      events.value = [];
      lastLoadedTicker = "";
      return;
    }
    // Смена тикера: чистим до запроса, чтобы старые дивиденды не висели на новом тикере.
    // Тот же тикер: старые события сохраняем — сетевой сбой не должен затирать валидные.
    if (currentTicker !== lastLoadedTicker) events.value = [];
    const from = calendarFromDateIso(moscowTodayIso(), currentMonths);
    const result = await apiFetchRaw<TickerCalendarBody>(
      `/api/calendar/ticker/${encodeURIComponent(currentTicker)}?from=${encodeURIComponent(from)}`,
      { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    if (currentTicker !== ticker.value || currentMonths !== historyMonths.value) return; // ответ устарел
    if (result.ok && result.body !== null) {
      events.value = result.body.events ?? [];
      lastLoadedTicker = currentTicker;
    }
  }

  watch(state, (next) => { primitive.setState({ ...next }); }, { immediate: true, deep: true });
  watch(() => settings.value.calendar, applyAttachment, { deep: true });
  watch(api, applyAttachment);
  watch([ticker, historyMonths], () => { void loadEvents(); }, { immediate: true });
  onMounted(() => {
    document.addEventListener(THEME_EVENT, onThemeChanged);
    applyAttachment();
  });
  function onThemeChanged(): void {
    primitive.setState({ ...state.value, colors: calendarThemeColors() });
  }
  onUnmounted(() => {
    document.removeEventListener(THEME_EVENT, onThemeChanged);
    attachedTo?.detachPrimitive(primitive);
    attachedTo = null;
  });
  return { primitive };
}
