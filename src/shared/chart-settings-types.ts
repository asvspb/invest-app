/**
 * @fileoverview Типы и дефолты «Центра настроек графика» (spec-chart-settings-center).
 * Чистые данные без DOM; санитайзеры/миграции — chart-settings-migrate.ts.
 */

import { DEFAULT_CHART_VP } from "./chart-settings-vp";
import { DEFAULT_CHART_CALENDAR } from "./chart-settings-calendar";

export interface ChartCandlesSettings {
  upColor: string | null;
  downColor: string | null;
  wickUpColor: string | null;
  wickDownColor: string | null;
  borderVisible: boolean;
  wickVisible: boolean;
  palette: ChartPalettePreset;
}

export type ChartPalettePreset = "auto" | "classic" | "colorblind" | "monochrome";

export interface ChartMaStyleSettings {
  color: string | null;
  lineWidth: 1 | 2 | 3 | 4;
}

export type ChartMaSettings = Record<"ema20" | "sma50" | "sma200", ChartMaStyleSettings>;

export interface ChartDrawingDefaults {
  color: string | null;
  lineWidth: 1 | 2 | 3 | 4;
  fillOpacity: number | null;
}

export type ChartDrawingsSettings = Record<"trend" | "channel" | "fib", ChartDrawingDefaults>;

export interface ChartObvSettings {
  volCapPeriod: number;
  volCapMult: number;
  window: number;
  maLen: number;
  bbMult: number;
}

export interface ChartSignalsSettings {
  obv: ChartObvSettings;
}

export interface ChartIndicatorsSettings {
  rsMode: "mansfield" | "classic";
}

export interface ChartBacktestSettings {
  cashYieldPct: number;
}

export interface ChartSettings {
  version: 1;
  /** Секция Этапа 3 (опциональна в старых v1 — merge с DEFAULT_CHART_DISPLAY). */
  display?: import("./chart-settings-display").ChartDisplaySettings;
  /** Volume Profile (VPVR/FRVP/SVP): опциональна в старых v1 — merge с DEFAULT_CHART_VP. */
  volumeProfile?: import("./chart-settings-vp").ChartVolumeProfileSettings;
  /** События календаря (ТЗ-2): опциональна в старых v1 — merge с DEFAULT_CHART_CALENDAR. */
  calendar?: import("./chart-settings-calendar").ChartCalendarSettings;
  candles: ChartCandlesSettings;
  ma: ChartMaSettings;
  indicators: ChartIndicatorsSettings;
  drawings: ChartDrawingsSettings;
  signals: ChartSignalsSettings;
  backtest: ChartBacktestSettings;
}

export type ChartSettingsSection = Exclude<keyof ChartSettings, "version">;

export const CHART_PALETTE_PRESETS: Array<{ value: ChartPalettePreset; labelRu: string }> = [
  { value: "auto", labelRu: "Авто (тема)" },
  { value: "classic", labelRu: "Классика TV" },
  { value: "colorblind", labelRu: "Дальтоник (Okabe–Ito)" },
  { value: "monochrome", labelRu: "Монохром" },
];

export const CHART_SETTINGS_UI_TEXT = {
  MODAL_TITLE: "Настройки графика",
  SECTION_CANDLES: "Свечи и палитра",
  SECTION_MA: "Скользящие (MA)",
  SECTION_INDICATORS: "Индикаторы",
  SECTION_DRAWINGS: "Рисунки (по умолчанию)",
  SECTION_SIGNALS: "Сигналы и OBV",
  SECTION_BACKTEST: "Тестер",
  RESET_SECTION: "Сбросить секцию",
  RESET_ALL: "Сбросить всё",
  EXPORT: "Экспорт",
  IMPORT: "Импорт",
  IMPORT_PLACEHOLDER: "Вставьте JSON настроек…",
  IMPORT_OK: "Настройки импортированы",
  IMPORT_FAIL: "Импорт не удался: некорректный JSON или чужой формат",
  EXPORT_OK: "Настройки скопированы в буфер",
  EXPORT_FAIL: "Не удалось скопировать",
  AXIS_READ_ONLY: "Пороги и веса 5-осной системы калиброваны (DSR-бэктест C4) и не редактируются",
  OBV_CUSTOM: "OBV-iCalc: параметры отличаются от калиброванных",
  OBV_RESET: "Вернуть калиброванные",
  DRAWINGS_LOCAL_NOTE: "толщина применяется на рендере ко всем фигурам типа (style_json БД хранит только цвет/заливку)",
  COLOR_AUTO: "Авто",
} as const;

export const DEFAULT_CHART_SETTINGS: ChartSettings = {
  version: 1,
  candles: {
    upColor: null,
    downColor: null,
    wickUpColor: null,
    wickDownColor: null,
    borderVisible: true,
    wickVisible: true,
    palette: "auto",
  },
  ma: {
    ema20: { color: null, lineWidth: 2 },
    sma50: { color: null, lineWidth: 2 },
    sma200: { color: "#9d9220", lineWidth: 2 },
  },
  indicators: { rsMode: "mansfield" },
  drawings: {
    trend: { color: null, lineWidth: 2, fillOpacity: null },
    channel: { color: null, lineWidth: 2, fillOpacity: 0.12 },
    fib: { color: null, lineWidth: 1, fillOpacity: null },
  },
  signals: {
    obv: { volCapPeriod: 20, volCapMult: 3, window: 100, maLen: 20, bbMult: 2 },
  },
  backtest: { cashYieldPct: 0 },
  volumeProfile: { ...DEFAULT_CHART_VP },
  calendar: { ...DEFAULT_CHART_CALENDAR },
};

export const DRAWING_TOOL_LABELS_RU: Record<keyof ChartDrawingsSettings, string> = {
  trend: "Трендовая линия",
  channel: "Канал",
  fib: "Фибоначчи",
};
