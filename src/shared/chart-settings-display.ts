/**
 * @fileoverview Секция display «Центра настроек графика» (Этап 3, spec-chart-settings-stage3):
 * только отображение Pro-индикаторов — цвета/толщины/стили/видимость зон.
 * ЗАМОРОЖЕНО: любые периоды/множители/веса (тест-замок в chart-settings-display.test.ts
 * рекурсивно запрещает ключи period|len|mult|window|threshold|weight|cap…).
 */

export type ChartLineDash = "solid" | "dashed" | "dotted";

export interface ChartDisplayLine {
  color: string | null;
  lineWidth: number;
  lineStyle: ChartLineDash;
}

export interface ChartDisplaySupertrend {
  bullColor: string | null;
  bearColor: string | null;
  lineWidth: number;
  lineStyle: ChartLineDash;
}

export interface ChartDisplayDonchian {
  entryColor: string | null;
  exitColor: string | null;
  lineWidth: number;
  exitLineStyle: ChartLineDash;
}

export interface ChartDisplayBb {
  lineColor: string | null;
  lineWidth: number;
  lineStyle: ChartLineDash;
}

export type ChartVolumeDisplayMode = "volume" | "rvol";

export interface ChartDisplayVolume {
  upColor: string | null;
  downColor: string | null;
  /** Вид оверлея объёма: сырой объём или кратности RVOL (×). */
  mode: ChartVolumeDisplayMode;
}

export interface ChartDisplayObv {
  lineColor: string | null;
  maColor: string | null;
  bandColor: string | null;
  lineWidth: number;
  showBands: boolean;
  showZones: boolean;
}

export interface ChartDisplayRsi {
  lineColor: string | null;
  signalColor: string | null;
  lineWidth: number;
  showZones: boolean;
  zoneLineStyle: ChartLineDash;
}

export interface ChartDisplayRs {
  posColor: string | null;
  negColor: string | null;
  classicColor: string | null;
  smaColor: string | null;
  lineWidth: number;
  showZeroLine: boolean;
}

export interface ChartDisplayRvwap {
  color: string | null;
  lineWidth: number;
  showBand1: boolean;
  showBand2: boolean;
}

export interface ChartDisplaySettings {
  supertrend: ChartDisplaySupertrend;
  donchian: ChartDisplayDonchian;
  bb: ChartDisplayBb;
  volume: ChartDisplayVolume;
  obv: ChartDisplayObv;
  rsi: ChartDisplayRsi;
  rs: ChartDisplayRs;
  rvwap: ChartDisplayRvwap;
}

export const DEFAULT_CHART_DISPLAY: ChartDisplaySettings = {
  supertrend: { bullColor: null, bearColor: null, lineWidth: 2, lineStyle: "solid" },
  donchian: { entryColor: null, exitColor: null, lineWidth: 1, exitLineStyle: "dashed" },
  bb: { lineColor: null, lineWidth: 1, lineStyle: "solid" },
  volume: { upColor: null, downColor: null, mode: "volume" },
  obv: { lineColor: null, maColor: null, bandColor: null, lineWidth: 2, showBands: true, showZones: true },
  rsi: { lineColor: null, signalColor: null, lineWidth: 2, showZones: true, zoneLineStyle: "dashed" },
  rs: { posColor: null, negColor: null, classicColor: null, smaColor: null, lineWidth: 2, showZeroLine: true },
  rvwap: { color: null, lineWidth: 2, showBand1: true, showBand2: true },
};

export const CHART_DISPLAY_UI_TEXT = {
  SECTION_OVERLAYS: "Оверлеи на графике",
  SECTION_PANES: "Нижние панели и объём",
  FROZEN_NOTE: "Периоды индикаторов калиброваны (DSR C4) и не редактируются — настраивается только отображение",
  COLOR_AUTO: "Авто",
  ST_LABEL: "Supertrend",
  DC_LABEL: "Donchian 55/20",
  BB_LABEL: "Полосы Боллинджера",
  VOLUME_LABEL: "Объём (RVOL)",
  OBV_LABEL: "OBV-iCalc",
  RSI_LABEL: "RSI 14",
  RS_LABEL: "RS / Mansfield",
  RVWAP_LABEL: "Pro Rolling VWAP",
  LINE_COLOR: "Линия",
  SIGNAL_COLOR: "Сигнальная",
  MA_COLOR: "MA",
  BAND_COLOR: "Полосы",
  BULL_COLOR: "Бычий",
  BEAR_COLOR: "Медвежий",
  ENTRY_COLOR: "Вход",
  EXIT_COLOR: "Выход",
  POS_COLOR: "Положит.",
  NEG_COLOR: "Отрицат.",
  CLASSIC_COLOR: "Классика",
  SHOW_ZONES: "Уровни",
  SHOW_BANDS: "Полосы",
  SHOW_ZERO: "Нулевая",
  SHOW_BAND_1: "Полоса ±1σ",
  SHOW_BAND_2: "Полоса ±2σ",
  WIDTH_LABEL: "Толщина",
  STYLE_LABEL: "Стиль",
  VOLUME_MODE_LABEL: "Вид объёма",
  VOLUME_MODE_VOLUME: "Объём",
  VOLUME_MODE_RVOL: "RVOL (кратность)",
  DASH_SOLID: "Сплошная",
  DASH_DASHED: "Пунктир",
  DASH_DOTTED: "Точки",
} as const;

/** Цвет кастома или «Авто» (fallback передаёт вызывающий код — токен темы). */
export function displayColorOf(custom: string | null | undefined, autoColor: string): string {
  return custom ?? autoColor;
}

/** Даш-стиль настройки → LWC LineStyle (0 solid, 1 dotted, 2 dashed). */
export function dashToLwc(dash: ChartLineDash | undefined): 0 | 1 | 2 {
  return dash === "dotted" ? 1 : dash === "dashed" ? 2 : 0;
}

/** Санитайзер секции display: clamp 1..4, hex-валидация, whitelist полей без периодов. */
export function sanitizeDisplay(raw: Record<string, unknown>): ChartDisplaySettings {
  const d = DEFAULT_CHART_DISPLAY;
  const hex = (v: unknown): string | null =>
    typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim().toLowerCase() : null;
  const width = (v: unknown, fallback: number): number => {
    const num = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
    return Number.isFinite(num) ? Math.min(4, Math.max(1, Math.round(num))) : fallback;
  };
  const dash = (v: unknown, fallback: ChartLineDash): ChartLineDash =>
    v === "dashed" || v === "dotted" || v === "solid" ? v : fallback;
  const bool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);
  const st = asRecordLike(raw.supertrend);
  const dc = asRecordLike(raw.donchian);
  const bb = asRecordLike(raw.bb);
  const vol = asRecordLike(raw.volume);
  const obv = asRecordLike(raw.obv);
  const rsi = asRecordLike(raw.rsi);
  const rs = asRecordLike(raw.rs);
  const rvw = asRecordLike(raw.rvwap);
  return {
    supertrend: { bullColor: hex(st.bullColor), bearColor: hex(st.bearColor), lineWidth: width(st.lineWidth, d.supertrend.lineWidth), lineStyle: dash(st.lineStyle, d.supertrend.lineStyle) },
    donchian: { entryColor: hex(dc.entryColor), exitColor: hex(dc.exitColor), lineWidth: width(dc.lineWidth, d.donchian.lineWidth), exitLineStyle: dash(dc.exitLineStyle, d.donchian.exitLineStyle) },
    bb: { lineColor: hex(bb.lineColor), lineWidth: width(bb.lineWidth, d.bb.lineWidth), lineStyle: dash(bb.lineStyle, d.bb.lineStyle) },
    volume: { upColor: hex(vol.upColor), downColor: hex(vol.downColor), mode: vol.mode === "rvol" ? "rvol" : "volume" },
    obv: { lineColor: hex(obv.lineColor), maColor: hex(obv.maColor), bandColor: hex(obv.bandColor), lineWidth: width(obv.lineWidth, d.obv.lineWidth), showBands: bool(obv.showBands, d.obv.showBands), showZones: bool(obv.showZones, d.obv.showZones) },
    rsi: { lineColor: hex(rsi.lineColor), signalColor: hex(rsi.signalColor), lineWidth: width(rsi.lineWidth, d.rsi.lineWidth), showZones: bool(rsi.showZones, d.rsi.showZones), zoneLineStyle: dash(rsi.zoneLineStyle, d.rsi.zoneLineStyle) },
    rs: { posColor: hex(rs.posColor), negColor: hex(rs.negColor), classicColor: hex(rs.classicColor), smaColor: hex(rs.smaColor), lineWidth: width(rs.lineWidth, d.rs.lineWidth), showZeroLine: bool(rs.showZeroLine, d.rs.showZeroLine) },
    rvwap: { color: hex(rvw.color), lineWidth: width(rvw.lineWidth, d.rvwap.lineWidth), showBand1: bool(rvw.showBand1, d.rvwap.showBand1), showBand2: bool(rvw.showBand2, d.rvwap.showBand2) },
  };
}

function asRecordLike(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
