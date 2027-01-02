/**
 * @fileoverview Состояние и загрузка «Календаря событий (РФ)» на «Рынке» (ТЗ-2 §4.2.1).
 * Публичный GET /api/calendar/events; мутации через apiFetchRaw (write_forbidden →
 * событие auth:required). Форматирование и валидация — здесь (.ts, слепое пятно TS 7).
 */

import { computed, ref } from "vue";
import { filterCalendarEvents, moscowTodayIso } from "@shared/calendar-core";
import type { CalendarCategory, CalendarEvent, CalendarResponse } from "@shared/calendar-types";
import { SECTOR_LABELS_RU } from "@shared/sector-rules";
import { apiFetchRaw } from "../api-client";

const RANGE_YEARS = 1;
const DATE_LEN = 10;

export const CALENDAR_UI_TEXT = {
  TITLE: "Календарь событий (РФ)",
  REFRESH: "Обновить",
  SYNC: "Синк источников",
  ADD_EVENT: "+ Событие",
  FILTER_ALL: "Все",
  ONLY_PORTFOLIO: "Только портфель",
  PORTFOLIO_LOCKED: "Откройте сессию для привязки к портфелю",
  EMPTY: "Событий в выбранном горизонте нет",
  TODAY_BADGE: "сегодня",
  DAYS_UNTIL: (n: number): string => (n > 0 ? `через ${n} дн.` : `${-n} дн. назад`),
  UNCONFIRMED: "не подтверждено",
  MOVED: (from: string): string => `перенесено с ${from}`,
  CANCELLED: "отменено",
  DONE: "состоялось",
  IN_PORTFOLIO: "В портфеле",
  MSK: "МСК",
  SYNC_OK: "Синк запущен",
  SYNC_COOLDOWN: "Синк не так давно запускался — подождите",
  DELETE: "Удалить",
  EDIT: "Изменить",
} as const;

export const CALENDAR_CATEGORIES: Array<{ key: CalendarCategory | "all"; label: string }> = [
  { key: "all", label: "Все" },
  { key: "dkp", label: "ДКП" },
  { key: "bonds", label: "Облигации" },
  { key: "dividends", label: "Дивиденды" },
  { key: "legislation", label: "Законы" },
  { key: "moex", label: "MOEX" },
  { key: "corporate", label: "Эмитенты" },
];

export const CALENDAR_WINDOW_OPTIONS: ReadonlyArray<{ days: number; label: string }> = [
  { days: 7, label: "7 дн." },
  { days: 30, label: "30 дн." },
  { days: 90, label: "90 дн." },
  { days: 365, label: "Год" },
];

export const CALENDAR_SECTOR_OPTIONS: ReadonlyArray<{ key: string; label: string }> =
  Object.entries(SECTOR_LABELS_RU).map(([key, label]) => ({ key, label }));

/** dd.MM (yy) из YYYY-MM-DD. */
export function formatEventDate(iso: string): string {
  const month = iso.slice(5, 7);
  const day = iso.slice(8, DATE_LEN);
  return `${day}.${month}`;
}

const IMPORTANCE_CLASS: Record<string, string> = { high: "cal-dot-high", med: "cal-dot-med", low: "cal-dot-low" };
const TYPE_LABELS: Partial<Record<CalendarEvent["type"], string>> = {
  cbr_rate: "Ключевая ставка", cbr_publication: "Публикация ЦБ", cbr_survey: "Опрос ЦБ",
  rosstat_cpi: "Инфляция Росстата", bond_coupon: "Купон", bond_maturity: "Погашение",
  bond_offer: "Оферта", bond_amortization: "Амортизация", dividend_ex: "Див-отсечка",
  dividend_record: "Реестр дивидендов", dividend_board: "Совет директоров",
  legislation: "Закон", tax_deadline: "Налоговый дедлайн", ldv_date: "ЛДВ",
  moex_holiday: "Праздник MOEX", moex_expiration: "Экспирация", moex_index_review: "Пересмотр индексов",
  earnings: "Отчётность", agm: "ГОСА",
};

export const eventImportanceClass = (event: CalendarEvent): string => IMPORTANCE_CLASS[event.importance] ?? "cal-dot-low";
export const eventTypeLabel = (event: CalendarEvent): string =>
  TYPE_LABELS[event.type] ?? event.type;

/** Окно запроса: [сегодня MSK, сегодня + 1 год]. */
function calendarEventsUrl(): string {
  const from = moscowTodayIso();
  const to = new Date(Date.parse(`${from}T00:00:00Z`) + RANGE_YEARS * 365 * 86_400_000)
    .toISOString().slice(0, DATE_LEN);
  return `/api/calendar/events?from=${from}&to=${to}`;
}

export function useEventCalendar() {
  const data = ref<CalendarResponse | null>(null);
  const loading = ref(false);
  const error = ref<string | null>(null);
  const syncing = ref(false);
  const syncNote = ref("");
  const windowDays = ref<number>(30);
  const category = ref<CalendarCategory | "all">("all");
  const tickerQuery = ref("");
  const onlyPortfolio = ref(false);

  const visibleEvents = computed<CalendarEvent[]>(() => {
    const response = data.value;
    if (response === null) return [];
    return filterCalendarEvents(response.events, {
      windowDays: windowDays.value,
      categories: category.value === "all" ? [] : [category.value],
      ticker: tickerQuery.value.trim() === "" ? undefined : tickerQuery.value.trim(),
      onlyPortfolio: onlyPortfolio.value,
    }, response.todayMsk);
  });

  async function load(): Promise<void> {
    loading.value = true;
    error.value = null;
    const result = await apiFetchRaw<CalendarResponse>(calendarEventsUrl(), { timeoutMs: 30_000 });
    loading.value = false;
    if (result.body !== null && result.ok) {
      data.value = result.body;
      return;
    }
    error.value = result.networkError ?? `HTTP ${result.status}`;
  }

  async function syncSources(): Promise<void> {
    syncing.value = true;
    syncNote.value = "";
    const result = await apiFetchRaw<{ synced?: string[]; error?: string }>(
      "/api/calendar/sync",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}), timeoutMs: 30_000 },
    );
    syncing.value = false;
    if (result.ok) {
      syncNote.value = CALENDAR_UI_TEXT.SYNC_OK;
      await load();
      return;
    }
    syncNote.value = result.status === 429
      ? CALENDAR_UI_TEXT.SYNC_COOLDOWN
      : result.body?.error ?? `HTTP ${result.status}`;
  }

  /** Ручное событие/оверрайд. input — форма дровера в snake_case контракте API. */
  async function saveManualEvent(payload: Record<string, unknown>): Promise<string | null> {
    const result = await apiFetchRaw<CalendarEvent>("/api/calendar/events", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload), timeoutMs: 20_000,
    });
    if (result.ok) {
      await load();
      return null;
    }
    return result.body === null ? `HTTP ${result.status}` : String((result.body as { error?: string }).error ?? `HTTP ${result.status}`);
  }

  async function removeManualEvent(manualId: number): Promise<void> {
    await apiFetchRaw(`/api/calendar/events/${manualId}`, { method: "DELETE", timeoutMs: 20_000 });
    await load();
  }

  return {
    data, loading, error, syncing, syncNote,
    windowDays, category, tickerQuery, onlyPortfolio,
    visibleEvents, load, syncSources, saveManualEvent, removeManualEvent,
  };
}
