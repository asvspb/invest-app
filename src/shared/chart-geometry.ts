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

/** Fib level prices anchored low → high: `low + (high − low) × ratio`
 * so 0.809 is always higher (green zone) and 0.191 is lower (red zone). */
export function fibLevels(p1: DrawingPoint, p2: DrawingPoint): FibLevel[] {
  const low = Math.min(p1.price, p2.price);
  const high = Math.max(p1.price, p2.price);
  return FIB_RATIOS.map((ratio) => ({
    ratio,
    price: low + (high - low) * ratio,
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

/** Endpoints of the parallel line of a channel in the (time, price) domain. */
export interface ChannelShift {
  s0: DrawingPoint;
  s1: DrawingPoint;
}

/**
 * Parallel line of a channel in the PRICE domain: the base line p1→p2 is continued
 * to the time of p3 and then shifted so that it passes through p3. The price levels
 * of the channel stay the same on every timeframe (a pixel shift would not).
 * Null for a degenerate base line (p1 and p2 at the same time).
 */
export function channelShiftDomain(
  p1: DrawingPoint,
  p2: DrawingPoint,
  p3: DrawingPoint,
): ChannelShift | null {
  const t1 = toMs(p1.time);
  const t2 = toMs(p2.time);
  const t3 = toMs(p3.time);
  if (Number.isNaN(t1) || Number.isNaN(t2) || Number.isNaN(t3)) return null;
  const span = t2 - t1;
  if (span === 0) return null;
  const u = (t3 - t1) / span;
  const dPrice = p3.price - (p1.price + (p2.price - p1.price) * u);
  return {
    s0: { time: p1.time, price: p1.price + dPrice },
    s1: { time: p2.time, price: p2.price + dPrice },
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

/** Ширина вертикальной ленты Fib и зона подписей слева от неё (хит-тест без DOM). */
export const FIB_BAND_WIDTH = 12;
export const FIB_LABEL_HIT_LEFT = 96;

/** Хит-тест сохранённого Fib: вертикальная лента ±tolerance или подпись слева на уровне. */
export function hitFibBand(
  x: number, y: number, anchorX: number, levelYs: readonly number[], tolerance: number,
): boolean {
  if (levelYs.length === 0) return false;
  const half = FIB_BAND_WIDTH / 2;
  const minY = Math.min(...levelYs);
  const maxY = Math.max(...levelYs);
  if (x >= anchorX - half - tolerance && x <= anchorX + half + tolerance
    && y >= minY - tolerance && y <= maxY + tolerance) return true;
  return x >= anchorX - half - FIB_LABEL_HIT_LEFT && x <= anchorX - half
    && levelYs.some((ly) => Math.abs(ly - y) <= tolerance);
}
