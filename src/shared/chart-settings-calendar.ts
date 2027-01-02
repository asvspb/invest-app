/**
 * @fileoverview Секция calendar «Центра настроек графика» (ТЗ-2 §4.2.2 + ТЗ-UX):
 * тумблер «События», «Показать все» и глубина истории `historyMonths` (1..60 мес.,
 * будущие запланированные события видны всегда). Чистые данные + санитайзер,
 * паттерн chart-settings-vp.ts.
 */

export interface ChartCalendarSettings {
  /** Слой событий на графике включён. */
  enabled: boolean;
  /** true — рисовать и med/low; false — только high (cbr_rate, dividend_ex, legislation). */
  showAll: boolean;
  /** Глубина истории прошлых событий на графике, мес. (1..60); будущие видны всегда. */
  historyMonths: number;
}

export const MIN_CALENDAR_HISTORY_MONTHS = 1;
export const MAX_CALENDAR_HISTORY_MONTHS = 60;
export const DEFAULT_CALENDAR_HISTORY_MONTHS = 12;

export const CHART_CALENDAR_HISTORY_PRESETS: readonly number[] = [3, 6, 12, 24, 60];

export const DEFAULT_CHART_CALENDAR: ChartCalendarSettings = {
  enabled: true,
  showAll: false,
  historyMonths: DEFAULT_CALENDAR_HISTORY_MONTHS,
};

function clampHistoryMonths(value: number): number {
  return Math.min(
    MAX_CALENDAR_HISTORY_MONTHS,
    Math.max(MIN_CALENDAR_HISTORY_MONTHS, Math.round(value)),
  );
}

export function sanitizeChartCalendar(raw: unknown): ChartCalendarSettings {
  const record = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const historyMonths = typeof record.historyMonths === "number" && Number.isFinite(record.historyMonths)
    ? clampHistoryMonths(record.historyMonths)
    : DEFAULT_CALENDAR_HISTORY_MONTHS;
  return {
    enabled: typeof record.enabled === "boolean" ? record.enabled : DEFAULT_CHART_CALENDAR.enabled,
    showAll: typeof record.showAll === "boolean" ? record.showAll : DEFAULT_CHART_CALENDAR.showAll,
    historyMonths,
  };
}

/** Последний день целевого месяца (UTC) → число. */
function daysInMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/**
 * ISO-дата, от которой тянуть историю: `todayIso` минус `months` календарных
 * месяцев с клампом дня по последнему дню целевого месяца
 * (2027-03-31 − 1 → 2027-02-28; 2024-03-31 − 1 → 2024-02-29).
 */
export function calendarFromDateIso(todayIso: string, months: number): string {
  const clamped = clampHistoryMonths(months);
  const parsed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayIso);
  if (parsed === null) return todayIso;
  const year = Number(parsed[1]);
  const monthIndex = Number(parsed[2]) - 1;
  const day = Number(parsed[3]);
  const total = year * 12 + monthIndex - clamped;
  const targetYear = Math.floor(total / 12);
  const targetMonth = total % 12;
  const targetDay = Math.min(day, daysInMonth(targetYear, targetMonth));
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${String(targetYear).padStart(4, "0")}-${pad(targetMonth + 1)}-${pad(targetDay)}`;
}

export const CHART_CALENDAR_UI_TEXT = {
  SECTION_TITLE: "События календаря",
  ENABLED: "Показывать события календаря (ЦБ / дивиденды / законы / экспирации)",
  SHOW_ALL: "Показать все (по умолчанию только high: ЦБ, див-отсечка, законы)",
  HISTORY_MONTHS_LABEL: "Период истории (мес.)",
  HISTORY_MONTHS_HINT:
    "Прошлые события за выбранное число месяцев; будущие запланированные события видны всегда",
  MONTH_SHORT: "М",
} as const;
