/**
 * @fileoverview Cross-timeframe drawing geometry — pure functions (no DOM).
 * A drawing is stored in (time, price); its on-screen shape is derived from the bars
 * of the currently shown timeframe (D/W/M/Y), so it keeps its geometry on any of them.
 */

export type ChartDrawingTool = "trendline" | "channel" | "fib";

export interface DrawingPoint {
  /** ISO date `YYYY-MM-DD`. */
  time: string;
  price: number;
}

export interface ChartDrawing {
  id: string;
  ticker: string;
  tool_type: ChartDrawingTool;
  points: DrawingPoint[];
  style_json: string | null;
  scale_mode: "linear";
  created_at: string;
  updated_at: string;
}

export const DRAWING_TOOL_POINTS: Record<ChartDrawingTool, number> = {
  trendline: 2,
  channel: 3,
  fib: 2,
};

export const CHART_DRAWING_TOOLS: readonly ChartDrawingTool[] = ["trendline", "channel", "fib"];

/** Fib retracement & extension ratios, computed in price-space (never in pixels). */
export const FIB_RATIOS: readonly number[] = [
  0, 0.191, 0.377, 0.5, 0.61, 0.809, 1, 1.618, 2.618,
];

function toMs(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

/**
 * Fractional logical index of `time` on a series of bar dates (ascending).
 * Inside the series — linear interpolation between the neighbouring bars;
 * outside — extrapolation by the average bar step, so the slope is preserved.
 */
export function fractionalLogical(barDates: readonly string[], time: string): number {
  const count = barDates.length;
  if (count === 0) return 0;
  if (count === 1) return 0;
  const t = toMs(time);
  const firstMs = toMs(barDates[0] as string);
  const lastMs = toMs(barDates[count - 1] as string);
  const avgStep = (lastMs - firstMs) / (count - 1);
  if (avgStep <= 0) return 0;
  if (t <= firstMs) return (t - firstMs) / avgStep;
  if (t >= lastMs) return (count - 1) + (t - lastMs) / avgStep;
  let lo = 0;
  let hi = count - 1;
  // First bar strictly after `time`.
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (toMs(barDates[mid] as string) <= t) lo = mid;
    else hi = mid;
  }
  const loMs = toMs(barDates[lo] as string);
  const span = toMs(barDates[hi] as string) - loMs;
  return span > 0 ? lo + (t - loMs) / span : lo;
}

const MS_PER_DAY = 86_400_000;

/**
 * Inverse of `fractionalLogical`: ISO date of a (fractional) logical index,
 * rounded to a whole day. Returns null for an empty series.
 */
export function logicalToDate(barDates: readonly string[], logical: number): string | null {
  const count = barDates.length;
  const first = barDates[0];
  if (!first) return null;
  const last = barDates[count - 1] ?? first;
  const avgStep = count > 1 ? (toMs(last) - toMs(first)) / (count - 1) : MS_PER_DAY;
  let ms: number;
  if (logical <= 0 || count === 1) {
    ms = toMs(first) + logical * avgStep;
  } else if (logical >= count - 1) {
    ms = toMs(last) + (logical - (count - 1)) * avgStep;
  } else {
    const lo = Math.floor(logical);
    const loMs = toMs(barDates[lo] ?? first);
    const hiMs = toMs(barDates[lo + 1] ?? last);
    ms = loMs + (logical - lo) * (hiMs - loMs);
  }
  return new Date(Math.round(ms / MS_PER_DAY) * MS_PER_DAY).toISOString().slice(0, 10);
}

const COLLAPSED_MIN_PX = 2;

/** On a coarse timeframe two anchors can land on (almost) the same pixel. */
export function isCollapsedDrawing(x1: number, x2: number, minPx = COLLAPSED_MIN_PX): boolean {
  return Math.abs(x2 - x1) < minPx;
}

export interface FibLevel {
  ratio: number;
  price: number;
  isExtension: boolean;
}

/** Fib level prices of the segment p2 → p1: `p2 + (p1 − p2) × ratio`. */
export function fibLevels(p1: DrawingPoint, p2: DrawingPoint): FibLevel[] {
  return FIB_RATIOS.map((ratio) => ({
    ratio,
    price: p2.price + (p1.price - p2.price) * ratio,
    isExtension: ratio < 0 || ratio > 1,
  }));
}

export interface XY {
  x: number;
  y: number;
}

const DEGENERATE_EPS = 1e-6;

/** Lines of a parallel channel in pixel space: the base line a→b and its copy
 * shifted vertically (in price-space) to pass through c, avoiding horizontal drift. */
export function channelLines(a: XY, b: XY, c: XY): { base: [XY, XY]; shifted: [XY, XY]; offset: XY } {
  const dx = b.x - a.x;
  const dy = Math.abs(dx) < DEGENERATE_EPS
    ? c.y - a.y
    : c.y - (a.y + ((b.y - a.y) / dx) * (c.x - a.x));
  const offset: XY = { x: 0, y: dy };
  return {
    base: [a, b],
    shifted: [{ x: a.x, y: a.y + dy }, { x: b.x, y: b.y + dy }],
    offset,
  };
}

function cross(o: XY, p: XY, q: XY): number {
  return (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
}

/** True when point (x, y) lies inside or on the boundary of parallelogram a→b→s1→s0. */
export function pointInParallelogram(x: number, y: number, a: XY, b: XY, s1: XY, s0: XY): boolean {
  const area = Math.abs(cross(a, b, s0));
  if (area < DEGENERATE_EPS) return false;
  const pt: XY = { x, y };
  const c1 = cross(a, b, pt);
  const c2 = cross(b, s1, pt);
  const c3 = cross(s1, s0, pt);
  const c4 = cross(s0, a, pt);
  const hasNeg = c1 < 0 || c2 < 0 || c3 < 0 || c4 < 0;
  const hasPos = c1 > 0 || c2 > 0 || c3 > 0 || c4 > 0;
  return !(hasNeg && hasPos);
}

export interface DrawingStyle {
  color?: string;
}

export const DRAWING_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export const MAX_STYLE_JSON_LENGTH = 200;

export const DRAWING_COLOR_PRESETS: readonly string[] = [
  "#2962ff",
  "#089981",
  "#f23645",
  "#ff9800",
  "#9c27b0",
  "#00acc1",
  "#e91e63",
  "#787b86",
];

/** Validates `style_json` from client/DB. Returns `null` for empty, normalized JSON string, or `undefined` if invalid. */
export function validateDrawingStyleJson(raw: unknown): string | null | undefined {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string" || raw.length > MAX_STYLE_JSON_LENGTH) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  const record = parsed as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "color" && key !== "fillOpacity") return undefined;
  }
  const out: { color?: string; fillOpacity?: number } = {};
  if (record.color !== undefined) {
    if (typeof record.color !== "string" || !DRAWING_COLOR_RE.test(record.color)) return undefined;
    out.color = record.color.toLowerCase();
  }
  if (record.fillOpacity !== undefined) {
    if (typeof record.fillOpacity !== "number" || !Number.isFinite(record.fillOpacity) || record.fillOpacity < 0 || record.fillOpacity > 1) return undefined;
    out.fillOpacity = Number(record.fillOpacity.toFixed(2));
  }
  return Object.keys(out).length === 0 ? null : JSON.stringify(out);
}

/** Extracts validated hex color from `style_json`, or `null` when absent/invalid. */
export function parseDrawingColor(styleJson: string | null): string | null {
  if (!styleJson) return null;
  try {
    const parsed = JSON.parse(styleJson) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const { color } = parsed as { color?: unknown };
    return typeof color === "string" && DRAWING_COLOR_RE.test(color) ? color.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Extracts validated fillOpacity (0..1) from `style_json`, or `null` when absent/invalid. */
export function parseDrawingOpacity(styleJson: string | null): number | null {
  if (!styleJson) return null;
  try {
    const parsed = JSON.parse(styleJson) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const { fillOpacity } = parsed as { fillOpacity?: unknown };
    return typeof fillOpacity === "number" && Number.isFinite(fillOpacity) && fillOpacity >= 0 && fillOpacity <= 1 ? fillOpacity : null;
  } catch {
    return null;
  }
}
