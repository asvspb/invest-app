/**
 * @fileoverview Trend state and colour of the chart "channel" drawing — pure logic
 * (no DOM, no canvas). Spec: docs/ai/spec-channel-trend-indicator.md.
 *
 * The channel's first two points define the base line; its slope gives the trend
 * (up / down / flat) and the channel's time span gives the colour intensity.
 */

import type { DrawingPoint } from "./chart-geometry";

/** Normalised angle (deg) below which the channel counts as flat. */
export const CHANNEL_FLAT_EPS_DEG = 2;
/** Calendar days in a year — the grey zone ends here. */
export const ONE_YEAR_DAYS = 365;
/** Calendar days in ten years — the maximum colour intensity. */
export const TEN_YEARS_DAYS = 3650;
/** Ceiling of saturation and lightness of the trend colours. */
export const MAX_SATURATION = 0.8;
export const MAX_LIGHTNESS = 0.8;
/** The steepest angle of the gradient (45° = the price doubled over the channel span). */
export const MAX_TREND_DEG = 45;

const MS_PER_DAY = 86_400_000;
const DEG = 180 / Math.PI;

export type ChannelTrendState = "up" | "down" | "flat";

export interface ChannelTrend {
  state: ChannelTrendState;
  /** Normalised angle in degrees: (−90, +90); 0 = flat. */
  angleDeg: number;
  /** log2(end / start): 1 = doubled, −1 = halved. */
  kNorm: number;
  /** Channel span in calendar days. */
  periodDays: number;
  /** Colour intensity: 0 = grey (muted), 1 = fully saturated trend colour. */
  factor: number;
}

/** Theme colours the trend gradient is built from (hex or rgb() strings). */
export interface ChannelPalette {
  muted: string;
  flat: string;
  up: string;
  down: string;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTo(value: number, digits: number): number {
  const step = 10 ** digits;
  return Math.round(value * step) / step;
}

/** ISO date → UTC midnight in ms; NaN for an invalid date. */
function toMs(time: string): number {
  if (typeof time !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(time)) return Number.NaN;
  const ms = Date.parse(`${time}T00:00:00Z`);
  return Number.isNaN(ms) ? Number.NaN : ms;
}

function validPrice(price: unknown): price is number {
  return typeof price === "number" && Number.isFinite(price) && price > 0;
}

/**
 * Trend of a channel from its first two points. The point order is normalised by
 * date (a channel may be drawn right-to-left), so the result does not depend on it.
 * Returns null for a degenerate channel (same date, invalid date or price).
 */
export function analyzeChannelTrend(points: readonly DrawingPoint[]): ChannelTrend | null {
  const p1 = points[0];
  const p2 = points[1];
  if (!p1 || !p2) return null;
  if (!validPrice(p1.price) || !validPrice(p2.price)) return null;
  const ms1 = toMs(p1.time);
  const ms2 = toMs(p2.time);
  if (Number.isNaN(ms1) || Number.isNaN(ms2)) return null;
  const [start, end] = ms1 <= ms2 ? [p1, p2] : [p2, p1];
  const periodDays = (toMs(end.time) - toMs(start.time)) / MS_PER_DAY;
  if (periodDays <= 0) return null;
  const kNorm = Math.log2(end.price / start.price);
  const angleDeg = roundTo(Math.atan(kNorm) * DEG, 6);
  const absAngle = Math.abs(angleDeg);
  const state: ChannelTrendState =
    absAngle <= CHANNEL_FLAT_EPS_DEG ? "flat" : kNorm > 0 ? "up" : "down";
  const factor = clamp(
    (periodDays - ONE_YEAR_DAYS) / (TEN_YEARS_DAYS - ONE_YEAR_DAYS),
    0,
    1,
  );
  return { state, angleDeg, kNorm, periodDays, factor };
}

/** Gradient position: 0 = flat (yellow), 1 = the steepest trend (green / red). */
export function channelTrendGradient(trend: ChannelTrend): number {
  const absAngle = Math.abs(trend.angleDeg);
  if (absAngle <= CHANNEL_FLAT_EPS_DEG) return 0;
  return clamp(
    (absAngle - CHANNEL_FLAT_EPS_DEG) / (MAX_TREND_DEG - CHANNEL_FLAT_EPS_DEG),
    0,
    1,
  );
}

function parseColor(input: string): Rgb | null {
  const value = input.trim().toLowerCase();
  if (value.startsWith("#")) {
    const hex = value.slice(1);
    if (hex.length === 3) {
      const [r, g, b] = [hex[0], hex[1], hex[2]].map((ch) => Number.parseInt(`${ch}${ch}`, 16));
      if ([r, g, b].some((c) => Number.isNaN(c))) return null;
      return { r: r ?? 0, g: g ?? 0, b: b ?? 0 };
    }
    if (hex.length === 6) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      if ([r, g, b].some((c) => Number.isNaN(c))) return null;
      return { r, g, b };
    }
    return null;
  }
  const match = /^rgba?\(([^)]+)\)$/.exec(value);
  if (!match) return null;
  const parts = (match[1] ?? "").split(",").map((part) => Number.parseFloat(part.trim()));
  if (parts.length < 3 || parts.some((c) => Number.isNaN(c))) return null;
  return { r: parts[0] ?? 0, g: parts[1] ?? 0, b: parts[2] ?? 0 };
}

function toHex(color: Rgb): string {
  const channel = (value: number): string =>
    Math.round(clamp(value, 0, 255)).toString(16).padStart(2, "0");
  return `#${channel(color.r)}${channel(color.g)}${channel(color.b)}`;
}

function rgbToHsl(color: Rgb): { h: number; s: number; l: number } {
  const r = color.r / 255;
  const g = color.g / 255;
  const b = color.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return { h, s, l };
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = h / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x]
      : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  return { r: ((r ?? 0) + m) * 255, g: ((g ?? 0) + m) * 255, b: ((b ?? 0) + m) * 255 };
}

/** Saturation and lightness are capped: the trend colour never exceeds the ceiling. */
function capColor(color: Rgb): Rgb {
  const { h, s, l } = rgbToHsl(color);
  return hslToRgb(h, Math.min(s, MAX_SATURATION), Math.min(l, MAX_LIGHTNESS));
}

function roundColor(color: Rgb): Rgb {
  return { r: Math.round(color.r), g: Math.round(color.g), b: Math.round(color.b) };
}

/**
 * The ceiling must hold for the colour that is actually painted: quantising to
 * 8-bit can push saturation slightly over the cap, so the cap is re-applied and
 * re-checked on the rounded colour.
 */
function enforceCap(color: Rgb): Rgb {
  let targetS = MAX_SATURATION;
  let targetL = MAX_LIGHTNESS;
  let current = roundColor(color);
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const { h, s, l } = rgbToHsl(current);
    if (s <= MAX_SATURATION + 1e-9 && l <= MAX_LIGHTNESS + 1e-9) return current;
    current = roundColor(hslToRgb(h, Math.min(s, targetS), Math.min(l, targetL)));
    targetS = Math.max(0, targetS - 0.01);
    targetL = Math.max(0, targetL - 0.01);
  }
  return current;
}

function mixRgb(from: Rgb, to: Rgb, t: number): Rgb {
  const ratio = clamp(t, 0, 1);
  return {
    r: from.r + (to.r - from.r) * ratio,
    g: from.g + (to.g - from.g) * ratio,
    b: from.b + (to.b - from.b) * ratio,
  };
}

/**
 * Colour of a channel trend: grey while the channel is shorter than a year, then
 * the trend hue mixed in by the channel length. Returns a canonical #rrggbb.
 */
export function resolveChannelTrendColor(
  trend: ChannelTrend,
  palette: ChannelPalette,
): string | null {
  const muted = parseColor(palette.muted);
  const flat = parseColor(palette.flat);
  const up = parseColor(palette.up);
  const down = parseColor(palette.down);
  if (!muted || !flat || !up || !down) return null;
  const flatCapped = capColor(flat);
  const target = trend.state === "up" ? capColor(up) : trend.state === "down" ? capColor(down) : flatCapped;
  const hueTarget =
    trend.state === "flat" ? flatCapped : mixRgb(flatCapped, target, channelTrendGradient(trend));
  const final = mixRgb(muted, hueTarget, trend.factor);
  return toHex(enforceCap(final));
}

/**
 * Colour of a channel shape: a manual colour wins (the trend indicator is off),
 * otherwise the auto trend colour; null when the channel is degenerate.
 */
export function selectChannelColor(
  points: readonly DrawingPoint[],
  manualColor: string | null | undefined,
  palette: ChannelPalette,
): string | null {
  if (manualColor) return manualColor;
  const trend = analyzeChannelTrend(points);
  if (!trend) return null;
  return resolveChannelTrendColor(trend, palette);
}
