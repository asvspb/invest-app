/**
 * @fileoverview Ленивая загрузка ближайших событий календаря для «Портфеля»
 * (ТЗ-2 §4.2.3): окно 90 дн., индексация по secid, дифференцированные окна бейджей
 * (≤ 60 дн. оферта/погашение, ≤ 30 дн. купон/див/ЛДВ — из calendar-core).
 * Форматирование бейджей — здесь (.ts, слепое пятно TS 7).
 */

import { computed, onMounted, ref } from "vue";
import { BADGE_LONG_TYPES, isWithinPortfolioBadgeWindow } from "@shared/calendar-core";
import type { CalendarEvent, CalendarResponse } from "@shared/calendar-types";
import { apiFetchRaw } from "../api-client";

const WINDOW_DAYS = 90;
const TOP_EVENTS_LIMIT = 3;
const REQUEST_TIMEOUT_MS = 20_000;

export const PORTFOLIO_CALENDAR_UI_TEXT = {
  STRIP_TITLE: "Ближайшие события портфеля",
  LOCKED: "Откройте сессию, чтобы привязать календарь к лотам",
  BADGE_LABELS: {
    bond_coupon: "Купон",
    bond_offer: "Оферта",
    bond_maturity: "Погашение",
    dividend_ex: "Див",
    ldv_date: "ЛДВ",
  } as Record<string, string>,
  TODAY: "сегодня",
  DAYS: (n: number): string => `через ${n} дн.`,
} as const;

export interface CalendarBadge {
  event: CalendarEvent;
  label: string;
  title: string;
}

/** Текст бейджа «Купон через 5 дн.» + title с датой/размером/пометкой неопределённости. */
export function badgeForLotEvent(event: CalendarEvent): CalendarBadge | null {
  const daysUntil = event.daysUntil;
  if (daysUntil === undefined || !isWithinPortfolioBadgeWindow(event.type, daysUntil)) return null;
  const label = PORTFOLIO_CALENDAR_UI_TEXT.BADGE_LABELS[event.type] ?? event.type;
  const parts = [event.date];
  const size = event.actual ?? event.forecast;
  if (size !== null) parts.push(size);
  if (event.unconfirmed) parts.push("не подтверждено");
  return {
    event,
    label: daysUntil === 0
      ? `${label} ${PORTFOLIO_CALENDAR_UI_TEXT.TODAY}`
      : `${label} ${PORTFOLIO_CALENDAR_UI_TEXT.DAYS(daysUntil)}`,
    title: parts.join(" · "),
  };
}

export function usePortfolioCalendar() {
  const events = ref<CalendarEvent[]>([]);
  const portfolioLocked = ref(false);
  const loading = ref(false);

  async function load(): Promise<void> {
    loading.value = true;
    const result = await apiFetchRaw<CalendarResponse>(
      `/api/calendar/events?windowDays=${WINDOW_DAYS}`, { timeoutMs: REQUEST_TIMEOUT_MS },
    );
    loading.value = false;
    if (result.ok && result.body !== null) {
      events.value = result.body.events;
      portfolioLocked.value = result.body.portfolioLocked === true;
      return;
    }
    events.value = [];
  }

  const bySecid = computed<Map<string, CalendarEvent[]>>(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const event of events.value) {
      if (BADGE_LONG_TYPES.has(event.type) || event.type === "bond_coupon"
        || event.type === "dividend_ex" || event.type === "ldv_date") {
        for (const ticker of event.tickers) {
          const list = map.get(ticker) ?? [];
          list.push(event);
          map.set(ticker, list);
        }
      }
    }
    return map;
  });

  const badgesByLotSecid = computed<Map<string, CalendarBadge[]>>(() => {
    const map = new Map<string, CalendarBadge[]>();
    for (const [secid, secidEvents] of bySecid.value) {
      const badges = secidEvents
        .map(badgeForLotEvent)
        .filter((badge): badge is CalendarBadge => badge !== null)
        .sort((a, b) => (a.event.daysUntil ?? 0) - (b.event.daysUntil ?? 0));
      if (badges.length > 0) map.set(secid, badges);
    }
    return map;
  });

  /** Полоса над таблицей: до 3 ближайших событий, привязанных к лотам. */
  const topEvents = computed<CalendarEvent[]>(() =>
    events.value
      .filter((event) => event.portfolioMatch !== null && event.portfolioMatch !== undefined)
      .slice(0, TOP_EVENTS_LIMIT),
  );

  onMounted(() => { void load(); });

  return { badgesByLotSecid, topEvents, portfolioLocked, loading, uiText: PORTFOLIO_CALENDAR_UI_TEXT, reload: load };
}
