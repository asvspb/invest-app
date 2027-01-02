/**
 * @fileoverview Чистое ядро календаря (ТЗ-2 §3.3): дни, предыдущий торговый день,
 * авто-статусы, слияние авто/ручных событий, фильтры. Без DOM и Express.
 */

import type {
  CalendarEvent,
  CalendarImportance,
  CalendarQuery,
  CalendarStatus,
} from "./calendar-types";

const MS_PER_DAY = 86_400_000;
const IMPORTANCE_RANK: Record<CalendarImportance, number> = { high: 0, med: 1, low: 2 };

/** Окна бейджей «Портфеля» (§9 п.3): оферта/погашение — длинное, купон/див/ЛДВ — короткое. */
export const BADGE_WINDOW_LONG_DAYS = 60;
export const BADGE_WINDOW_SHORT_DAYS = 30;
/** Типы с длинным окном (≤ 60 дн.) для бейджей открытых лотов. */
export const BADGE_LONG_TYPES: ReadonlySet<string> = new Set(["bond_offer", "bond_maturity"]);

/** Сегодняшняя ISO-дата (YYYY-MM-DD) в Europe/Moscow — единый календарь контура РФ. */
export const moscowTodayIso = (): string =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });

/** Целое число дней: from → to (отрицательное — to раньше from; 0 — тот же день). */
export function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return NaN;
  return Math.round((to - from) / MS_PER_DAY);
}

const isWeekendUtc = (iso: string): boolean => {
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
};

function shiftDateUtc(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Ближайший торговый день строго раньше `isoDate` (T−1 див-отсечка, ТЗ-2 §3.3 п.2):
 * пропускает субботу, воскресенье и даты праздников MOEX (`moex_holiday`).
 */
export function prevBusinessDay(isoDate: string, holidays: readonly string[] = []): string {
  const off = new Set(holidays);
  let candidate = shiftDateUtc(isoDate, -1);
  while (isWeekendUtc(candidate) || off.has(candidate)) {
    candidate = shiftDateUtc(candidate, -1);
  }
  return candidate;
}

/** Авто-источники, по которым прошедшая плановая дата закрывается статусом `done` (§3.3 п.1). */
const AUTO_DONE_SOURCES: ReadonlySet<string> = new Set(["cbr", "moex_iss", "tax_rule"]);

function autoStatusFor(event: CalendarEvent, todayMsk: string): CalendarStatus {
  if (event.status !== "planned" || event.unconfirmed) return event.status;
  if (!AUTO_DONE_SOURCES.has(event.sourceKind)) return event.status;
  return event.date < todayMsk ? "done" : "planned";
}

/** Поля ручного оверрайда (override_event_id) поверх авто-события (§3.3 п.1). */
const OVERRIDABLE_FIELDS = [
  "status", "date", "movedFromDate", "unconfirmed", "actual", "forecast", "details",
] as const;

/** Применение ручного патча к авто-событию с сохранением manualId и остальных полей. */
function applyManualOverride(auto: CalendarEvent, manual: CalendarEvent): CalendarEvent {
  const merged: CalendarEvent = { ...auto, manualId: manual.manualId ?? null };
  for (const field of OVERRIDABLE_FIELDS) {
    const value = manual[field];
    if (value !== null && value !== undefined && value !== "") {
      Object.assign(merged, { [field]: value });
    }
  }
  return merged;
}

function compareEvents(a: CalendarEvent, b: CalendarEvent): number {
  if (a.date !== b.date) return a.date.localeCompare(b.date);
  const aTime = a.timeMsk ?? "\uFFFF";
  const bTime = b.timeMsk ?? "\uFFFF";
  if (aTime !== bTime) return aTime.localeCompare(bTime); // NULLS LAST
  const byRank = IMPORTANCE_RANK[a.importance] - IMPORTANCE_RANK[b.importance];
  if (byRank !== 0) return byRank;
  return a.id.localeCompare(b.id);
}

/**
 * Слияние авто-событий и ручных (CRUD calendar_manual_events) → нормализованный отсортированный список.
 * - `id` ручных событий: `manual:<id>`; авто перекрываются по `override_event_id`.
 * - Авто-статус: плановое прошедшее событие авто-источника → `done`; неподтверждённое остаётся `planned`.
 */
export function mergeAndNormalizeEvents(
  autoEvents: readonly CalendarEvent[],
  manualEvents: readonly CalendarEvent[],
  todayMsk: string,
): CalendarEvent[] {
  const autoById = new Map<string, CalendarEvent>();
  for (const event of autoEvents) autoById.set(event.id, event);
  const overridden = new Set<string>();
  const extras: CalendarEvent[] = [];
  for (const manual of manualEvents) {
    const targetId = manual.id.startsWith("manual:") ? null : manual.id;
    const auto = targetId !== null ? autoById.get(manual.id) : undefined;
    if (auto) {
      overridden.add(auto.id);
      const patched = applyManualOverride(auto, manual);
      autoById.set(auto.id, { ...patched, status: autoStatusFor(patched, todayMsk) });
    } else {
      extras.push({ ...manual, id: manual.id.startsWith("manual:") ? manual.id : `manual:${manual.id}` });
    }
  }
  const merged: CalendarEvent[] = [];
  for (const event of autoById.values()) {
    const withStatus = overridden.has(event.id) ? event : { ...event, status: autoStatusFor(event, todayMsk) };
    merged.push({ ...withStatus, daysUntil: daysBetween(todayMsk, withStatus.date) });
  }
  for (const extra of extras) {
    merged.push({ ...extra, daysUntil: daysBetween(todayMsk, extra.date) });
  }
  return merged.sort(compareEvents);
}

/** Ограничение диапазона фильтра при заданном окне windowDays (7|30|90|365). */
export function resolveQueryRange(query: CalendarQuery, todayMsk: string): { from: string; to: string } | null {
  if (query.from !== undefined && query.to !== undefined) return { from: query.from, to: query.to };
  const windowDays = query.windowDays;
  if (windowDays === undefined || !Number.isInteger(windowDays) || windowDays <= 0) return null;
  return { from: todayMsk, to: shiftDateUtc(todayMsk, windowDays) };
}

/**
 * Фильтры панели (ТЗ-2 §3.3 п.3): диапазон/окно, категории, типы, тикер, сектор,
 * «только портфель», прошедшие и отменённые.
 */
export function filterCalendarEvents(
  events: readonly CalendarEvent[],
  query: CalendarQuery,
  todayMsk: string,
): CalendarEvent[] {
  const range = resolveQueryRange(query, todayMsk);
  const ticker = query.ticker?.trim().toUpperCase();
  const out: CalendarEvent[] = [];
  for (const event of events) {
    if (range && (event.date < range.from || event.date > range.to)) continue;
    if (query.categories !== undefined && query.categories.length > 0
      && !query.categories.includes(event.category)) continue;
    if (query.types !== undefined && query.types.length > 0
      && !query.types.includes(event.type)) continue;
    if (query.sector !== undefined && !event.sectors.some((s) => s === query.sector)) continue;
    if (ticker !== undefined && ticker !== ""
      && !event.tickers.some((t) => t.toUpperCase() === ticker)) continue;
    if (query.onlyPortfolio === true && !event.portfolioMatch) continue;
    if (query.includePast !== true && event.date < todayMsk) continue;
    if (query.includeCancelled !== true && event.status === "cancelled") continue;
    out.push(event);
  }
  return out;
}

/** Бейдж открытого лота: событие в окне своего типа (≤ 60 дн. оферта/погашение, ≤ 30 дн. остальное). */
export function isWithinPortfolioBadgeWindow(type: string, daysUntil: number): boolean {
  const window = BADGE_LONG_TYPES.has(type) ? BADGE_WINDOW_LONG_DAYS : BADGE_WINDOW_SHORT_DAYS;
  return daysUntil >= 0 && daysUntil <= window;
}
