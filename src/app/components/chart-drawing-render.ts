/**
 * @fileoverview Canvas rendering of chart drawings (trendline / channel / fib) in
 * media coordinates — HiDPI-safe: the target scales the context, we draw in CSS px.
 */

type Context2D = CanvasRenderingContext2D;

import { formatDecimal } from "@shared/format";
import { readToken } from "./chart-theme";
import { channelLines, fibLevels, type ChartDrawingTool, type DrawingPoint, type XY } from "@shared/chart-geometry";
import { FILL_ALPHA, hexToRgba } from "./chart-drawing-helpers";

export interface DrawingColors {
  line: string;
  fill: string;
  handle: string;
  selected: string;
  text: string;
}

/** A shape to draw: a saved drawing or the live preview (`preview`). */
export interface ShapeInput {
  id: string;
  tool: ChartDrawingTool;
  points: DrawingPoint[];
  color?: string | null;
  preview?: boolean;
}

/** Projected (pixel) shape from the last draw — the base for hit tests. */
export interface ShapeVisual {
  id: string;
  tool: ChartDrawingTool;
  xy: XY[];
  collapsed: boolean;
}

const LINE_WIDTH = 2;
const SELECTED_LINE_WIDTH = 2.5;
const HANDLE_RADIUS = 5;
export const COLLAPSED_MARKER_RADIUS = 6;
const FULL_CIRCLE = Math.PI * 2;

/** Distance from a point to a segment — used for both hit tests and tests. */
export function distanceToSegment(x: number, y: number, a: XY, b: XY): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(x - a.x, y - a.y);
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / lengthSq));
  return Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
}

function line(context: Context2D, a: XY, b: XY, color: string, width = LINE_WIDTH): void {
  context.strokeStyle = color;
  context.lineWidth = width;
  context.beginPath();
  context.moveTo(a.x, a.y);
  context.lineTo(b.x, b.y);
  context.stroke();
}

function circle(context: Context2D, at: XY, radius: number, fill: string, stroke: string): void {
  context.fillStyle = fill;
  context.strokeStyle = stroke;
  context.lineWidth = LINE_WIDTH;
  context.beginPath();
  context.arc(at.x, at.y, radius, 0, FULL_CIRCLE);
  context.fill();
  context.stroke();
}

/** Compact marker instead of a degenerate shape (anchors collapsed on a coarse tf). */
function drawCollapsed(context: Context2D, at: XY, color: string, text: string): void {
  const r = COLLAPSED_MARKER_RADIUS;
  context.fillStyle = color;
  context.beginPath();
  context.moveTo(at.x, at.y - r);
  context.lineTo(at.x + r, at.y);
  context.lineTo(at.x, at.y + r);
  context.lineTo(at.x - r, at.y);
  context.closePath();
  context.fill();
  context.fillStyle = text;
  context.font = "bold 10px sans-serif";
  context.textAlign = "left";
  context.fillText("масштаб", at.x + r + 4, at.y + 3);
}

interface ShapeStyle {
  color: string;
  fill: string;
  lineWidth: number;
  withHandles: boolean;
}

function drawHandles(context: Context2D, xy: XY[], colors: DrawingColors): void {
  for (const point of xy) circle(context, point, HANDLE_RADIUS, colors.handle, colors.text);
}

function drawChannel(
  context: Context2D,
  xy: XY[],
  style: ShapeStyle,
  colors: DrawingColors,
): void {
  const [a, b, c] = xy;
  if (!a) return;
  if (!b) {
    if (style.withHandles) drawHandles(context, xy, colors);
    return;
  }
  if (!c) {
    line(context, a, b, style.color, style.lineWidth);
    if (style.withHandles) drawHandles(context, xy, colors);
    return;
  }
  const { shifted } = channelLines(a, b, c);
  const [s0, s1] = shifted;
  // Fill between the lines: a → b → shifted(b) → shifted(a).
  context.fillStyle = style.fill;
  context.beginPath();
  context.moveTo(a.x, a.y);
  context.lineTo(b.x, b.y);
  context.lineTo(s1.x, s1.y);
  context.lineTo(s0.x, s0.y);
  context.closePath();
  context.fill();
  line(context, a, b, style.color, style.lineWidth);
  line(context, s0, s1, style.color, style.lineWidth);
  if (style.withHandles) drawHandles(context, xy, colors);
}

const FIB_BAND_WIDTH = 12;

function fibZoneColor(ratio: number, flipped: boolean): string {
  const r = flipped ? 1 - ratio : ratio;
  if (r >= 1.5) return readToken("--color-success");
  if (r >= 0.75) return `color-mix(in srgb, ${readToken("--color-success")} 60%, ${readToken("--color-surface")})`;
  if (r >= 0.35) return readToken("--color-warning");
  if (r >= 0.15) return `color-mix(in srgb, ${readToken("--color-danger")} 60%, ${readToken("--color-surface")})`;
  return readToken("--color-danger");
}

function drawFib(
  context: Context2D,
  visual: ShapeVisual,
  shape: ShapeInput,
  style: ShapeStyle,
  colors: DrawingColors,
  priceY: (price: number) => number | null,
): void {
  const [a, b] = visual.xy;
  if (!a || !b) {
    if (style.withHandles && a) drawHandles(context, visual.xy, colors);
    return;
  }
  const p1 = shape.points[0];
  const p2 = shape.points[1];
  if (!p1 || !p2) return;
  if (shape.preview) {
    context.setLineDash([4, 4]);
    line(context, a, b, style.color, 1);
    context.setLineDash([]);
  }

  const flipped = p2.price > p1.price;
  const rows = fibLevels(p1, p2)
    .filter((l) => l.price > 0)
    .map((l) => ({ ...l, y: priceY(l.price), color: fibZoneColor(l.ratio, flipped) }))
    .filter((l): l is typeof l & { y: number } => l.y !== null);
  if (rows.length === 0) {
    if (style.withHandles) drawHandles(context, visual.xy, colors);
    return;
  }

  const bandLeft = a.x - FIB_BAND_WIDTH / 2;
  const bandRight = a.x + FIB_BAND_WIDTH / 2;
  const ys = rows.map((r) => r.y);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  if (maxY > minY) {
    const grad = context.createLinearGradient(0, minY, 0, maxY);
    for (const r of rows) grad.addColorStop(Math.min(1, Math.max(0, (r.y - minY) / (maxY - minY))), r.color);
    context.save();
    context.globalAlpha = 0.55;
    context.fillStyle = grad;
    context.fillRect(bandLeft, minY, FIB_BAND_WIDTH, maxY - minY);
    context.restore();
  }

  context.font = "10px sans-serif";
  context.textAlign = "right";
  context.textBaseline = "middle";
  for (const r of rows) {
    line(context, { x: bandLeft, y: r.y }, { x: bandRight, y: r.y }, r.color, style.lineWidth);
    context.fillStyle = r.color;
    const ratioText = String(r.ratio).replace(".", ",");
    context.fillText(`${ratioText} (${formatDecimal(r.price)})`, bandLeft - 6, r.y);
  }
  context.textBaseline = "alphabetic";
  if (style.withHandles) drawHandles(context, visual.xy, colors);
}

export function drawShape(
  context: Context2D,
  visual: ShapeVisual,
  shape: ShapeInput,
  colors: DrawingColors,
  selectedId: string | null,
  priceY: (price: number) => number | null,
): void {
  const selected = visual.id !== "" && visual.id === selectedId;
  const color = shape.color ?? (shape.preview ? colors.selected : colors.line);
  const style: ShapeStyle = {
    color,
    fill: shape.color ? hexToRgba(shape.color, FILL_ALPHA) : colors.fill,
    lineWidth: selected ? SELECTED_LINE_WIDTH : LINE_WIDTH,
    withHandles: selected || shape.preview === true,
  };
  if (visual.collapsed) {
    drawCollapsed(context, visual.xy[0] ?? { x: 0, y: 0 }, style.color, colors.text);
    return;
  }
  if (visual.tool === "trendline") {
    const [a, b] = visual.xy;
    if (a && b) line(context, a, b, style.color, style.lineWidth);
    if (style.withHandles) drawHandles(context, visual.xy, colors);
  } else if (visual.tool === "channel") {
    drawChannel(context, visual.xy, style, colors);
  } else {
    drawFib(context, visual, shape, style, colors, priceY);
  }
}
