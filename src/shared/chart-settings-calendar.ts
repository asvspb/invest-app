/**
 * @fileoverview Секция calendar «Центра настроек графика» (ТЗ-2 §4.2.2): тумблер
 * «События» (вкл. по умолчанию) и «Показать все» (по умолчанию только high-события).
 * Чистые данные + санитайзер, паттерн chart-settings-vp.ts.
 */

export interface ChartCalendarSettings {
  /** Слой событий на графике включён. */
  enabled: boolean;
  /** true — рисовать и med/low; false — только high (cbr_rate, dividend_ex, legislation). */
  showAll: boolean;
}

export const DEFAULT_CHART_CALENDAR: ChartCalendarSettings = {
  enabled: true,
  showAll: false,
};

export function sanitizeChartCalendar(raw: unknown): ChartCalendarSettings {
  const record = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return {
    enabled: typeof record.enabled === "boolean" ? record.enabled : DEFAULT_CHART_CALENDAR.enabled,
    showAll: typeof record.showAll === "boolean" ? record.showAll : DEFAULT_CHART_CALENDAR.showAll,
  };
}

export const CHART_CALENDAR_UI_TEXT = {
  SECTION_TITLE: "События календаря",
  ENABLED: "Показывать события календаря (ЦБ / дивиденды / законы / экспирации)",
  SHOW_ALL: "Показать все (по умолчанию только high: ЦБ, див-отсечка, законы)",
} as const;
