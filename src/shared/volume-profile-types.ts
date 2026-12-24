/**
 * @fileoverview Контракты ядра Volume Profile (VPVR / FRVP / SVP).
 * Чистые типы и константы без DOM; расчёт — volume-profile.ts.
 */

export type VpMode = "vpvr" | "frvp" | "svp";
export type VpDistribution = "uniform" | "triangular";
export type VpDeltaMode = "polarity" | "clv";
export type VpDisplayMode = "upDown" | "total" | "delta";
export type VpPlacement = "right" | "left";
export type VpSessionPeriod = "month" | "quarter" | "year" | "day" | "moex_main" | "moex_evening";
export type VpTimezone = "Europe/Moscow" | "UTC";

export type VpBinning =
  | { mode: "rows"; rowCount: number }
  | { mode: "ticks"; tickSize: number };

export interface VpCandle {
  /** "YYYY-MM-DD" */
  date: string;
  /** unix sec (v2 intraday); отсутствует у дневных баров. */
  time?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number | null;
}

export interface VpConfig {
  binning: VpBinning;
  distribution: VpDistribution;
  deltaMode: VpDeltaMode;
  /** clamp [50, 95], default 70 */
  valueAreaPct: number;
}

export interface VpBin {
  index: number;
  priceLow: number;
  priceHigh: number;
  priceMid: number;
  totalVol: number;
  upVol: number;
  downVol: number;
  /** upVol - downVol */
  delta: number;
  inValueArea: boolean;
}

export interface VpResult {
  status: "ok" | "no_volume";
  reason?: "empty" | "zero_volume";
  fromDate: string | null;
  toDate: string | null;
  barCount: number;
  /** Число нормализованных баров с vol > 0 (для пометки неполного объёма). */
  volumeBarCount: number;
  priceMin: number;
  priceMax: number;
  effectiveStep: number;
  stepCoalesced: boolean;
  totalVolume: number;
  maxBinVolume: number;
  maxAbsDelta: number;
  pocIndex: number | null;
  poc: number | null;
  valIndex: number | null;
  val: number | null;
  vahIndex: number | null;
  vah: number | null;
  vaVolume: number;
  vaShare: number;
  bins: VpBin[];
}

export interface VpSessionResult {
  /** "2026-11" | "2026-Q4" | "2026-11-18" */
  sessionKey: string;
  fromDate: string;
  toDate: string;
  profile: VpResult;
}

export interface VpSessionRange {
  sessionKey: string;
  fromDate: string;
  toDate: string;
  candles: VpCandle[];
}

export const VP_MIN_ROW_COUNT = 8;
export const VP_MAX_ROW_COUNT = 200;
export const VP_DEFAULT_ROW_COUNT = 48;
export const VP_MAX_BINS = 250;
export const VP_MIN_VA_PCT = 50;
export const VP_MAX_VA_PCT = 95;
export const VP_DEFAULT_VA_PCT = 70;
