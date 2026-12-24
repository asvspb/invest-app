/**
 * @fileoverview Секция volumeProfile «Центра настроек графика»: контракт настроек
 * Volume Profile (VPVR / FRVP / SVP), дефолты, UI-тексты и allowlist-санитайзер.
 * Чистые данные без DOM; подключение — chart-settings-types/migrate.
 */

import { parseIsoDate } from "./bond-dates";
import type {
  VpDeltaMode, VpDisplayMode, VpDistribution, VpMode, VpPlacement,
  VpSessionPeriod, VpTimezone,
} from "./volume-profile-types";

export interface VpFixedRange {
  fromDate: string;
  toDate: string;
}

export interface ChartVolumeProfileSettings {
  enabled: boolean;
  mode: VpMode;
  binningMode: "rows" | "ticks";
  rowCount: number;
  tickSize: number | null;
  distribution: VpDistribution;
  displayMode: VpDisplayMode;
  deltaMode: VpDeltaMode;
  valueAreaPct: number;
  widthPct: number;
  opacity: number;
  placement: VpPlacement;
  showPoc: boolean;
  showValueAreaLines: boolean;
  showAxisLabels: boolean;
  sessionPeriod: VpSessionPeriod;
  timezone: VpTimezone;
  fixedRange: VpFixedRange | null;
  upColor: string | null;
  downColor: string | null;
  pocColor: string | null;
  vaColor: string | null;
}

export const DEFAULT_CHART_VP: ChartVolumeProfileSettings = {
  enabled: false,
  mode: "vpvr",
  binningMode: "rows",
  rowCount: 48,
  tickSize: null,
  distribution: "uniform",
  displayMode: "upDown",
  deltaMode: "polarity",
  valueAreaPct: 70,
  widthPct: 28,
  opacity: 0.45,
  placement: "right",
  showPoc: true,
  showValueAreaLines: true,
  showAxisLabels: true,
  sessionPeriod: "month",
  timezone: "Europe/Moscow",
  fixedRange: null,
  upColor: null,
  downColor: null,
  pocColor: null,
  vaColor: null,
};

export const CHART_VP_UI_TEXT = {
  SECTION_TITLE: "Volume Profile (VPVR / FRVP / SVP)",
  ENABLE: "Показывать Volume Profile",
  MODE: "Режим",
  MODE_VPVR: "VPVR — видимый диапазон",
  MODE_FRVP: "FRVP — фиксированный диапазон",
  MODE_SVP: "SVP — по сессиям",
  BINNING: "Шаг корзин",
  BINNING_ROWS: "Число строк",
  BINNING_TICKS: "Размер тика",
  ROW_COUNT: "Строк",
  TICK_SIZE: "Тик (цена)",
  DISTRIBUTION: "Распределение объёма",
  DIST_UNIFORM: "Равномерное",
  DIST_TRIANGULAR: "Треугольное (к typical price)",
  DISPLAY_MODE: "Вид",
  DISPLAY_UPDOWN: "Вверх / вниз",
  DISPLAY_TOTAL: "Только объём",
  DISPLAY_DELTA: "Дельта",
  DELTA_MODE: "Разделение Up/Down",
  DELTA_POLARITY: "Полярность свечи (C vs O)",
  DELTA_CLV: "CLV (позиция закрытия)",
  VA_PCT: "Value Area, %",
  WIDTH_PCT: "Ширина, % панели",
  OPACITY: "Непрозрачность",
  PLACEMENT: "Сторона",
  PLACEMENT_RIGHT: "Справа",
  PLACEMENT_LEFT: "Слева",
  SHOW_POC: "Линия POC",
  SHOW_VA_LINES: "Границы Value Area (VAH/VAL)",
  SHOW_AXIS: "Метки на оси цены",
  SESSION_PERIOD: "Период сессий SVP",
  SESSION_MONTH: "Месяц",
  SESSION_QUARTER: "Квартал",
  SESSION_YEAR: "Год",
  SESSION_DAY: "День",
  SESSION_MOEX_MAIN: "Смена MOEX (основная)",
  SESSION_MOEX_EVENING: "Смена MOEX (вечерняя)",
  TIMEZONE: "Таймзона сессий",
  FIXED_FROM: "FRVP: от",
  FIXED_TO: "FRVP: до",
  FIXED_PICK: "Выбрать диапазон на графике",
  FIXED_PICK_ACTIVE: "Кликните 2 точки на графике (Esc — отмена)",
  FIXED_CLEAR: "Сбросить диапазон",
  FIXED_VISIBLE: "Зафиксировать видимый",
  FIXED_PRESET_PREFIX: "Пресет:",
  COLOR_UP: "Рост (Up)",
  COLOR_DOWN: "Падение (Down)",
  COLOR_POC: "POC",
  COLOR_VA: "Value Area",
  COLOR_AUTO: "Авто",
  METRICS: "Показатели",
  DISCLAIMER: "Объём распределяется по OHLCV-барам: тиковая лента недоступна, поэтому Up/Down и форма профиля — оценка (полярность свечи или CLV; равномерное или треугольное распределение).",
  LEGEND_PREFIX: "VP",
  LEGEND_NO_VOLUME: "VP: нет данных об объёме",
} as const;

const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const TICK_MAX = 1e9;

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function hex(value: unknown): string | null {
  return typeof value === "string" && HEX_RE.test(value.trim()) ? value.trim().toLowerCase() : null;
}
function num(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}
function int(value: unknown, min: number, max: number, fallback: number): number {
  return Math.round(num(value, min, max, fallback));
}
function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? value as T : fallback;
}
function sanitizeFixedRange(raw: unknown): VpFixedRange | null {
  const item = asRecord(raw);
  const from = typeof item.fromDate === "string" && parseIsoDate(item.fromDate) !== null ? item.fromDate : null;
  const to = typeof item.toDate === "string" && parseIsoDate(item.toDate) !== null ? item.toDate : null;
  if (!from || !to) return null;
  return from <= to ? { fromDate: from, toDate: to } : { fromDate: to, toDate: from };
}
function sanitizeTickSize(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed > 0 && parsed <= TICK_MAX ? parsed : null;
}

/** Allowlist-санитайзер секции volumeProfile (clamp, enum, hex, ISO-даты). */
export function sanitizeVolumeProfile(raw: Record<string, unknown>): ChartVolumeProfileSettings {
  const d = DEFAULT_CHART_VP;
  const binningMode = oneOf(raw.binningMode, ["rows", "ticks"] as const, d.binningMode);
  return {
    enabled: bool(raw.enabled, d.enabled),
    mode: oneOf(raw.mode, ["vpvr", "frvp", "svp"] as const, d.mode),
    binningMode,
    rowCount: int(raw.rowCount, 8, 200, d.rowCount),
    tickSize: sanitizeTickSize(raw.tickSize),
    distribution: oneOf(raw.distribution, ["uniform", "triangular"] as const, d.distribution),
    displayMode: oneOf(raw.displayMode, ["upDown", "total", "delta"] as const, d.displayMode),
    deltaMode: oneOf(raw.deltaMode, ["polarity", "clv"] as const, d.deltaMode),
    valueAreaPct: num(raw.valueAreaPct, 50, 95, d.valueAreaPct),
    widthPct: num(raw.widthPct, 10, 50, d.widthPct),
    opacity: num(raw.opacity, 0.15, 0.85, d.opacity),
    placement: oneOf(raw.placement, ["right", "left"] as const, d.placement),
    showPoc: bool(raw.showPoc, d.showPoc),
    showValueAreaLines: bool(raw.showValueAreaLines, d.showValueAreaLines),
    showAxisLabels: bool(raw.showAxisLabels, d.showAxisLabels),
    sessionPeriod: oneOf(raw.sessionPeriod, ["month", "quarter", "year", "day", "moex_main", "moex_evening"] as const, d.sessionPeriod),
    timezone: oneOf(raw.timezone, ["Europe/Moscow", "UTC"] as const, d.timezone),
    fixedRange: sanitizeFixedRange(raw.fixedRange),
    upColor: hex(raw.upColor),
    downColor: hex(raw.downColor),
    pocColor: hex(raw.pocColor),
    vaColor: hex(raw.vaColor),
  };
}
