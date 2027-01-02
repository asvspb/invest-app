/**
 * @fileoverview Санитайзеры, ленивая неразрушающая миграция старых localStorage-ключей,
 * экспорт/импорт и style_json для новых рисунков (spec-chart-settings-center В1/В2/В4).
 * Чистые функции (кроме точечного localStorage-доступа в loadOrMigrate).
 */

import { isIsoDate } from "./bond-dates";
import { sanitizeDisplay, DEFAULT_CHART_DISPLAY } from "./chart-settings-display";
import { sanitizeVolumeProfile, DEFAULT_CHART_VP } from "./chart-settings-vp";
import { sanitizeChartCalendar, DEFAULT_CHART_CALENDAR } from "./chart-settings-calendar";
import {
  DEFAULT_CHART_SETTINGS, type ChartBacktestSettings, type ChartCandlesSettings,
  type ChartDrawingsSettings, type ChartIndicatorsSettings, type ChartMaSettings,
  type ChartSettings, type ChartSettingsSection, type ChartSignalsSettings,
} from "./chart-settings-types";

export const CHART_SETTINGS_STORAGE_KEY = "invest.chart.settings.v1";
const MAX_IMPORT_BYTES = 64 * 1024;
const HEX_RE = /^#[0-9a-f]{6}$/;

type Unknown = Record<string, unknown>;

function asRecord(value: unknown): Unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Unknown : {};
}
function sanitizeHex(value: unknown): string | null {
  return typeof value === "string" && HEX_RE.test(value.trim()) ? value.trim().toLowerCase() : null;
}
function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(num) ? Math.min(max, Math.max(min, Math.round(num))) : fallback;
}
function clampFloat(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(num) ? Math.min(max, Math.max(min, num)) : fallback;
}
/** Убирает __proto__/constructor/prototype на любом уровне (спека В4). */
function stripDangerous(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripDangerous);
  if (typeof value === "object" && value !== null) {
    const out: Unknown = {};
    for (const [key, val] of Object.entries(value)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      out[key] = stripDangerous(val);
    }
    return out;
  }
  return value;
}

function sanitizeCandles(raw: Unknown): ChartCandlesSettings {
  const d = DEFAULT_CHART_SETTINGS.candles;
  const palette = raw.palette;
  return {
    upColor: sanitizeHex(raw.upColor),
    downColor: sanitizeHex(raw.downColor),
    wickUpColor: sanitizeHex(raw.wickUpColor),
    wickDownColor: sanitizeHex(raw.wickDownColor),
    borderVisible: typeof raw.borderVisible === "boolean" ? raw.borderVisible : d.borderVisible,
    wickVisible: typeof raw.wickVisible === "boolean" ? raw.wickVisible : d.wickVisible,
    palette: palette === "classic" || palette === "colorblind" || palette === "monochrome" ? palette : "auto",
  };
}

function sanitizeMa(raw: Unknown): ChartMaSettings {
  const out = { ...DEFAULT_CHART_SETTINGS.ma };
  for (const key of ["ema20", "sma50", "sma200"] as const) {
    const item = asRecord(raw[key]);
    const width = clampInt(item.lineWidth, 1, 4, out[key].lineWidth);
    out[key] = {
      color: sanitizeHex(item.color) ?? out[key].color,
      lineWidth: (width === 1 || width === 2 || width === 3 || width === 4 ? width : 2) as 1 | 2 | 3 | 4,
    };
  }
  return out;
}

function sanitizeDrawings(raw: Unknown): ChartDrawingsSettings {
  const out = { ...DEFAULT_CHART_SETTINGS.drawings };
  for (const key of ["trend", "channel", "fib"] as const) {
    const item = asRecord(raw[key]);
    const width = clampInt(item.lineWidth, 1, 4, out[key].lineWidth);
    out[key] = {
      color: sanitizeHex(item.color),
      lineWidth: (width === 1 || width === 2 || width === 3 || width === 4 ? width : 2) as 1 | 2 | 3 | 4,
      fillOpacity: item.fillOpacity === null || item.fillOpacity === undefined
        ? null
        : clampFloat(item.fillOpacity, 0, 1, out[key].fillOpacity ?? 0),
    };
  }
  return out;
}

function sanitizeSignals(raw: Unknown): ChartSignalsSettings {
  const d = DEFAULT_CHART_SETTINGS.signals.obv;
  const obv = asRecord(raw.obv);
  return {
    obv: {
      volCapPeriod: clampInt(obv.volCapPeriod, 2, 200, d.volCapPeriod),
      volCapMult: clampFloat(obv.volCapMult, 0.5, 10, d.volCapMult),
      window: clampInt(obv.window, 10, 500, d.window),
      maLen: clampInt(obv.maLen, 2, 200, d.maLen),
      bbMult: clampFloat(obv.bbMult, 0.5, 5, d.bbMult),
    },
  };
}

function sanitizeSettings(raw: Unknown): ChartSettings {
  const out: ChartSettings = {
    version: 1,
    candles: sanitizeCandles(asRecord(raw.candles)),
    ma: sanitizeMa(asRecord(raw.ma)),
    indicators: sanitizeIndicators(asRecord(raw.indicators)),
    drawings: sanitizeDrawings(asRecord(raw.drawings)),
    signals: sanitizeSignals(asRecord(raw.signals)),
    backtest: sanitizeBacktest(asRecord(raw.backtest)),
  };
  out.display = sanitizeDisplay(asRecord(raw.display)); // absent → DEFAULT (мягкое заполнение)
  out.volumeProfile = sanitizeVolumeProfile(asRecord(raw.volumeProfile)); // absent → DEFAULT
  out.calendar = sanitizeChartCalendar(asRecord(raw.calendar)); // absent → DEFAULT
  return out;
}

function sanitizeIndicators(raw: Unknown): ChartIndicatorsSettings {
  const mode = raw.rsMode;
  return { rsMode: mode === "mansfield" || mode === "classic" ? mode : DEFAULT_CHART_SETTINGS.indicators.rsMode };
}

function sanitizeBacktest(raw: Unknown): ChartBacktestSettings {
  return { cashYieldPct: clampFloat(raw.cashYieldPct, 0, 30, DEFAULT_CHART_SETTINGS.backtest.cashYieldPct) };
}

/** Чтение настроек с ленивой миграцией legacy-ключей и deep-merge секций. */
export function loadOrMigrateChartSettings(storage?: Storage): ChartSettings {
  const store: Storage | null = storage ?? globalThis.localStorage ?? null;
  if (store === null) return { ...DEFAULT_CHART_SETTINGS };
  let stored: Unknown = {};
  try {
    const raw = store.getItem(CHART_SETTINGS_STORAGE_KEY);
    if (raw) stored = asRecord(stripDangerous(JSON.parse(raw)));
  } catch {
    stored = {};
  }
  const base = sanitizeSettings(stored);
  const legacy = migrateLegacyFrom(store);
  return {
    version: 1,
    candles: legacy.candles ? sanitizeCandles(legacy.candles) : base.candles,
    ma: legacy.ma ? sanitizeMa(legacy.ma) : base.ma,
    indicators: legacy.indicators ? sanitizeIndicators(legacy.indicators) : base.indicators,
    drawings: base.drawings,
    signals: base.signals,
    backtest: legacy.backtest ? sanitizeBacktest(legacy.backtest) : base.backtest,
    display: base.display ?? DEFAULT_CHART_DISPLAY,
    volumeProfile: base.volumeProfile ?? DEFAULT_CHART_VP,
    calendar: base.calendar ?? DEFAULT_CHART_CALENDAR,
  };
}

function migrateLegacyFrom(storage: Storage): Partial<Record<ChartSettingsSection, Unknown>> {
  const migrated: Partial<Record<ChartSettingsSection, Unknown>> = {};
  try {
    const candleRaw = storage.getItem("chart-candle-style");
    if (candleRaw) migrated.candles = asRecord(stripDangerous(JSON.parse(candleRaw)));
    const maRaw = storage.getItem("chart-ma-styles");
    if (maRaw) migrated.ma = asRecord(stripDangerous(JSON.parse(maRaw)));
    const indRaw = storage.getItem("invest.chart.indicators.v1");
    if (indRaw) {
      const ind = asRecord(stripDangerous(JSON.parse(indRaw)));
      migrated.indicators = { rsMode: ind.rsMode };
    }
    const btRaw = storage.getItem("invest.chart.backtest.v1");
    if (btRaw) migrated.backtest = asRecord(stripDangerous(JSON.parse(btRaw)));
  } catch {
    /* битый legacy — пропускаем секцию */
  }
  return migrated;
}

const SECTION_SANITIZERS: Record<ChartSettingsSection, (raw: Unknown) => Unknown> = {
  candles: (raw) => sanitizeCandles(raw) as unknown as Unknown,
  ma: (raw) => sanitizeMa(raw) as unknown as Unknown,
  indicators: (raw) => sanitizeIndicators(raw) as unknown as Unknown,
  drawings: (raw) => sanitizeDrawings(raw) as unknown as Unknown,
  signals: (raw) => sanitizeSignals(raw) as unknown as Unknown,
  backtest: (raw) => sanitizeBacktest(raw) as unknown as Unknown,
  display: (raw) => sanitizeDisplay(raw) as unknown as Unknown,
  volumeProfile: (raw) => sanitizeVolumeProfile(raw) as unknown as Unknown,
  calendar: (raw) => sanitizeChartCalendar(raw) as unknown as Unknown,
};

/** Частичный импорт: только известные секции из конверта; throws при чужом формате. */
export function parseChartSettingsImport(raw: string): Partial<Record<ChartSettingsSection, Unknown>> {
  if (raw.length > MAX_IMPORT_BYTES) throw new Error("too large");
  const parsed = asRecord(stripDangerous(JSON.parse(raw)));
  if (parsed.schema !== "invest.chart.settings" || parsed.version !== 1) throw new Error("wrong schema");
  const settings = asRecord(parsed.settings);
  const out: Partial<Record<ChartSettingsSection, Unknown>> = {};
  for (const section of Object.keys(SECTION_SANITIZERS) as ChartSettingsSection[]) {
    const value = settings[section];
    if (value !== undefined) out[section] = SECTION_SANITIZERS[section](asRecord(value));
  }
  return out;
}

/** Экспортный конверт. */
export function serializeChartSettingsExport(settings: ChartSettings): string {
  return JSON.stringify({
    schema: "invest.chart.settings",
    version: 1,
    exportedAt: isIsoDate(new Date().toISOString().slice(0, 10)) ? new Date().toISOString() : null,
    settings,
  }, null, 2);
}

/** style_json для POST нового рисунка: строго серверный whitelist (color/fillOpacity). */
export function buildDrawingCreateStyleJson(
  tool: "trend" | "channel" | "fib",
  settings: ChartSettings,
): string | null {
  const defaults = settings.drawings[tool];
  // null-цвет = «Авто» (канал наследует индикацию тренда) → style_json не пишем вовсе.
  if (!defaults.color) return null;
  const style: { color?: string; fillOpacity?: number } = { color: defaults.color };
  if (tool === "channel" && defaults.fillOpacity !== null && defaults.fillOpacity !== undefined) {
    style.fillOpacity = defaults.fillOpacity;
  }
  return JSON.stringify(style);
}

