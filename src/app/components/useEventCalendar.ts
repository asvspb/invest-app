/**
 * @fileoverview Состояние и загрузка «Календаря событий (РФ)» на «Рынке» (ТЗ-2 §4.2.1).
 * Публичный GET /api/calendar/events; мутации через apiFetchRaw (write_forbidden →
 * событие auth:required). Форматирование и валидация — здесь (.ts, слепое пятно TS 7).
 */

import { computed, onUnmounted, ref, type Ref } from "vue";
import { filterCalendarEvents, moscowTodayIso } from "@shared/calendar-core";
import type { CalendarCategory, CalendarEvent, CalendarResponse } from "@shared/calendar-types";
import { SECTOR_LABELS_RU } from "@shared/sector-rules";
import { apiFetchRaw } from "../api-client";

const RANGE_YEARS = 1;
const DATE_LEN = 10;
/** Ожидание фонового синка после POST /sync: опрос revalidating, ограниченный по числу попыток. */
export const SYNC_POLL_INTERVAL_MS = 1_000;
export const SYNC_POLL_MAX_ATTEMPTS = 10;

/** Продолжать ли опрос: бэкенд синкает в фоне, ждём флаг revalidating=false (без бесконечного цикла). */
export function shouldContinueSyncPoll(revalidating: boolean, attempt: number): boolean {
  return revalidating && attempt < SYNC_POLL_MAX_ATTEMPTS;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => { setTimeout(resolve, ms); });

/** Опрос после фонового синка: завершается по revalidating=false, лимиту попыток или unmount. */
async function pollUntilSettled(
  isRevalidating: () => boolean,
  isDisposed: () => boolean,
  reload: () => Promise<void>,
): Promise<boolean> {
  for (let attempt = 0; shouldContinueSyncPoll(isRevalidating(), attempt); attempt += 1) {
    await sleep(SYNC_POLL_INTERVAL_MS);
    if (isDisposed()) return false;
    await reload();
  }
  return !isRevalidating();
}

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
  SYNC_STARTED: "Синк запущен, жду завершения…",
  SYNC_DONE: "Синк завершён, данные обновлены",
  SYNC_TIMEOUT: "Синк ещё идёт на сервере — данные обновятся при следующем обновлении",
  SYNC_COOLDOWN: "Синк не так давно запускался — подождите",
  REFRESHING: "обновление…",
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

/** Состояние загрузки: `loading` — только первичная (data === null), `refreshing` — тихая. */
interface LoadState {
  data: Ref<CalendarResponse | null>;
  loading: Ref<boolean>;
  refreshing: Ref<boolean>;
  error: Ref<string | null>;
}

/**
 * Загрузка календаря. Повторный вызов при уже показанных данных НЕ размонтирует
 * список (loading только на первичной загрузке) — фикс «дёрганья» после синка.
 */
async function loadCalendar(state: LoadState): Promise<void> {
  const primary = state.data.value === null;
  if (primary) state.loading.value = true; else state.refreshing.value = true;
  state.error.value = null;
  const result = await apiFetchRaw<CalendarResponse>(calendarEventsUrl(), { timeoutMs: 30_000 });
  state.loading.value = false;
  state.refreshing.value = false;
  if (result.body !== null && result.ok) {
    state.data.value = result.body;
    return;
  }
  if (primary) state.error.value = result.networkError ?? `HTTP ${result.status}`;
}

/** POST /api/calendar/sync + ожидание фонового синка (опрос revalidating). */
async function runSync(
  state: LoadState,
  syncing: Ref<boolean>,
  syncNote: Ref<string>,
  isDisposed: () => boolean,
): Promise<void> {
  syncing.value = true;
  syncNote.value = "";
  const result = await apiFetchRaw<{ synced?: string[]; error?: string }>(
    "/api/calendar/sync",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}), timeoutMs: 30_000 },
  );
  syncing.value = false;
  if (!result.ok) {
    syncNote.value = result.status === 429
      ? CALENDAR_UI_TEXT.SYNC_COOLDOWN
      : result.body?.error ?? `HTTP ${result.status}`;
    return;
  }
  syncNote.value = CALENDAR_UI_TEXT.SYNC_STARTED;
  const settled = await pollUntilSettled(
    () => state.data.value?.revalidating === true,
    isDisposed,
    () => loadCalendar(state),
  );
  if (isDisposed()) return;
  syncNote.value = settled ? CALENDAR_UI_TEXT.SYNC_DONE : CALENDAR_UI_TEXT.SYNC_TIMEOUT;
}

/** Создание/оверрайд ручного события; строка ошибки или null при успехе. */
async function saveManualEventRequest(payload: Record<string, unknown>): Promise<string | null> {
  const result = await apiFetchRaw<CalendarEvent>("/api/calendar/events", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload), timeoutMs: 20_000,
  });
  if (result.ok) return null;
  return result.body === null ? `HTTP ${result.status}` : String((result.body as { error?: string }).error ?? `HTTP ${result.status}`);
}

export function useEventCalendar() {
  /** Флаг размонтирования: остановка опроса синка (без утечек/гонок после unmount). */
  let disposed = false;
  const data = ref<CalendarResponse | null>(null);
  const loading = ref(false);
  /** Тихая перезагрузка при уже показанных данных: список не размонтируется (фикс мигания). */
  const refreshing = ref(false);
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

  const state: LoadState = { data, loading, refreshing, error };

  async function load(): Promise<void> { return loadCalendar(state); }
  async function syncSources(): Promise<void> { return runSync(state, syncing, syncNote, () => disposed); }

  /** Ручное событие/оверрайд: после успеха — тихая перезагрузка списка. */
  async function saveManualEvent(payload: Record<string, unknown>): Promise<string | null> {
    const errorText = await saveManualEventRequest(payload);
    if (errorText === null) await loadCalendar(state);
    return errorText;
  }

  async function removeManualEvent(manualId: number): Promise<void> {
    await apiFetchRaw(`/api/calendar/events/${manualId}`, { method: "DELETE", timeoutMs: 20_000 });
    await loadCalendar(state);
  }

  onUnmounted(() => { disposed = true; });

  return {
    data, loading, refreshing, error, syncing, syncNote,
    windowDays, category, tickerQuery, onlyPortfolio,
    visibleEvents, load, syncSources, saveManualEvent, removeManualEvent,
  };
}
