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

/** Fib retracement ratios, computed in price-space (never in pixels). */
export const FIB_RATIOS: readonly number[] = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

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

/** Fib level prices of the segment p2 → p1: `p2 + (p1 − p2) × ratio`. */
export function fibLevels(p1: DrawingPoint, p2: DrawingPoint): Array<{ ratio: number; price: number }> {
  return FIB_RATIOS.map((ratio) => ({ ratio, price: p2.price + (p1.price - p2.price) * ratio }));
}

export interface XY {
  x: number;
  y: number;
}

/** Lines of a parallel channel in pixel space: the base line a→b and its copy
 * shifted (along the normal) to pass through c. */
export function channelLines(a: XY, b: XY, c: XY): { base: [XY, XY]; shifted: [XY, XY]; offset: XY } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  let offset: XY = { x: 0, y: c.y - a.y };
  if (lengthSq > 0) {
    const t = ((c.x - a.x) * dx + (c.y - a.y) * dy) / lengthSq;
    offset = { x: c.x - (a.x + t * dx), y: c.y - (a.y + t * dy) };
  }
  return {
    base: [a, b],
    shifted: [{ x: a.x + offset.x, y: a.y + offset.y }, { x: b.x + offset.x, y: b.y + offset.y }],
    offset,
  };
}
