/**
 * @fileoverview Чистая сборка раскладки Volume Profile для графика: VPVR (видимый
 * диапазон), FRVP (фиксированный), SVP (сессии), sub-bar из дневных свечей и
 * строка легенды. Без DOM и Vue.
 */

import {
  computeVolumeProfile, getSessionKey, sliceCandlesByDateRange, splitSessionRanges, vpBucketEndDate,
} from "@shared/volume-profile";
import type { VpCandle, VpConfig, VpResult } from "@shared/volume-profile-types";
import type { ChartVolumeProfileSettings } from "@shared/chart-settings-vp";
import { CHART_VP_UI_TEXT } from "@shared/chart-settings-vp";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import { formatDecimal } from "@shared/format";

export interface VpLayoutSegment {
  profile: VpResult;
  /** Даты сегмента в шкале серии (для timeToCoordinate); null у VPVR. */
  fromDate: string | null;
  toDate: string | null;
}

export interface VpLayout {
  segments: VpLayoutSegment[];
  /** Даты промежуточных точек FRVP-пикера. */
  pickerDates: string[];
}

export type VpLegendStatus = "off" | "ok" | "no_volume" | "awaiting_range" | "awaiting_data";

export interface VpLegendInfo {
  status: VpLegendStatus;
  text: string;
}

export const EMPTY_VP_LAYOUT: VpLayout = { segments: [], pickerDates: [] };
export const VP_PARTIAL_VOLUME_THRESHOLD = 0.9;

/** Настройки → конфиг ядра. */
export function vpConfigOf(settings: ChartVolumeProfileSettings): VpConfig {
  const useTicks = settings.binningMode === "ticks" && settings.tickSize !== null && settings.tickSize > 0;
  return {
    binning: useTicks
      ? { mode: "ticks", tickSize: settings.tickSize as number }
      : { mode: "rows", rowCount: settings.rowCount },
    distribution: settings.distribution,
    deltaMode: settings.deltaMode,
    valueAreaPct: settings.valueAreaPct,
  };
}

/** Подлежащие дневные свечи внутри диапазона агрегированных баров (W/M/Y). */
export function subBarCandles(agg: VpCandle[], daily: VpCandle[], tf: ChartTimeframe): VpCandle[] {
  if (tf === "D" || daily.length === 0 || agg.length === 0) return agg;
  const first = agg[0]!.date;
  const last = agg[agg.length - 1]!.date;
  const sliced = sliceCandlesByDateRange(daily, first, vpBucketEndDate(last, tf));
  return sliced.length > 0 ? sliced : agg;
}

/** Ближайшая дата серии ≤ date (для якорей FRVP на бакетных датах W/M/Y). */
function seriesAnchorDate(agg: VpCandle[], date: string): string | null {
  if (agg.length === 0) return null;
  let found: string | null = null;
  for (const c of agg) {
    if (c.date <= date) found = c.date; else break;
  }
  return found ?? agg[0]!.date;
}

function sliceByRange(agg: VpCandle[], daily: VpCandle[], tf: ChartTimeframe, fromDate: string, toDate: string): VpCandle[] {
  if (tf !== "D" && daily.length > 0) {
    const sliced = sliceCandlesByDateRange(daily, fromDate, vpBucketEndDate(toDate, tf));
    if (sliced.length > 0) return sliced;
  }
  return sliceCandlesByDateRange(agg, fromDate, toDate);
}

/** VPVR: профиль по видимому срезу агрегированных свечей (sub-bar из D на W/M/Y). */
export function buildVpvrLayout(agg: VpCandle[], daily: VpCandle[], tf: ChartTimeframe, settings: ChartVolumeProfileSettings): VpLayout {
  if (agg.length === 0) return EMPTY_VP_LAYOUT;
  const profile = computeVolumeProfile(subBarCandles(agg, daily, tf), vpConfigOf(settings));
  return { segments: [{ profile, fromDate: null, toDate: null }], pickerDates: [] };
}

/** FRVP: профиль по фиксированному диапазону дат. */
export function buildFrvpLayout(
  agg: VpCandle[], daily: VpCandle[], tf: ChartTimeframe, settings: ChartVolumeProfileSettings,
  pickerDates: string[] = [],
): VpLayout {
  const range = settings.fixedRange;
  if (!range || agg.length === 0) return { segments: [], pickerDates };
  const source = sliceByRange(agg, daily, tf, range.fromDate, range.toDate);
  const profile = computeVolumeProfile(source, vpConfigOf(settings));
  return {
    segments: [{
      profile,
      fromDate: seriesAnchorDate(agg, range.fromDate),
      toDate: seriesAnchorDate(agg, range.toDate),
    }],
    pickerDates,
  };
}

/** SVP: отдельный профиль на каждую сессию видимого окна. */
export function buildSvpLayout(agg: VpCandle[], daily: VpCandle[], tf: ChartTimeframe, settings: ChartVolumeProfileSettings): VpLayout {
  if (agg.length === 0) return EMPTY_VP_LAYOUT;
  const config = vpConfigOf(settings);
  const segments: VpLayoutSegment[] = [];
  for (const range of splitSessionRanges(agg, settings.sessionPeriod, settings.timezone)) {
    const source = tf !== "D" && daily.length > 0
      ? sliceByRange(agg, daily, tf, range.fromDate, range.toDate)
      : range.candles;
    const profile = computeVolumeProfile(source, config);
    segments.push({ profile, fromDate: range.fromDate, toDate: range.toDate });
  }
  return { segments, pickerDates: [] };
}

function fmtPrice(value: number): string {
  return formatDecimal(value);
}

/** Строка легенды «VP POC … · VA …–…» либо понятный статус. */
export function vpLegendOf(layout: VpLayout, mode: ChartVolumeProfileSettings["mode"]): VpLegendInfo {
  if (mode === "frvp" && layout.segments.length === 0) {
    return { status: "awaiting_range", text: "VP FRVP: выберите диапазон дат" };
  }
  if (layout.segments.length === 0) return { status: "awaiting_data", text: CHART_VP_UI_TEXT.LEGEND_NO_VOLUME };
  const profile = layout.segments[layout.segments.length - 1]!.profile;
  if (profile.status !== "ok" || profile.poc === null || profile.val === null || profile.vah === null) {
    return { status: "no_volume", text: CHART_VP_UI_TEXT.LEGEND_NO_VOLUME };
  }
  let text = `${CHART_VP_UI_TEXT.LEGEND_PREFIX} POC ${fmtPrice(profile.poc)} · VA ${fmtPrice(profile.val)}–${fmtPrice(profile.vah)}`;
  if (profile.barCount > 0 && profile.volumeBarCount / profile.barCount < VP_PARTIAL_VOLUME_THRESHOLD) {
    text += ` · неполн. объём (${profile.volumeBarCount}/${profile.barCount})`;
  }
  return { status: "ok", text };
}

/** Ключ сессии агрегированного бара — для проверки попадания живого тика в SVP. */
export function sessionKeyOfDate(date: string, settings: ChartVolumeProfileSettings): string {
  const candle: VpCandle = { date, open: 0, high: 0, low: 0, close: 0, volume: 0 };
  return getSessionKey(candle, settings.sessionPeriod, settings.timezone);
}

/** Попадает ли дата живого тика в активное окно профиля. */
export function liveTickAffectsVp(
  layout: VpLayout, mode: ChartVolumeProfileSettings["mode"], settings: ChartVolumeProfileSettings,
  quoteDate: string, visibleIncludesLast: boolean,
): boolean {
  if (layout.segments.length === 0) return false;
  if (mode === "vpvr") return visibleIncludesLast;
  if (mode === "frvp") {
    const range = settings.fixedRange;
    return !!range && quoteDate >= range.fromDate && quoteDate <= range.toDate;
  }
  const last = layout.segments[layout.segments.length - 1]!;
  return last.toDate !== null && quoteDate >= last.toDate;
}
