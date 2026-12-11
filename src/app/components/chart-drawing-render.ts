/**
 * @fileoverview Canvas rendering of chart drawings (trendline / channel / fib) in
 * media coordinates — HiDPI-safe: the target scales the context, we draw in CSS px.
 */

type Context2D = CanvasRenderingContext2D;

import { channelLines, fibLevels, type ChartDrawingTool, type DrawingPoint, type XY } from "@shared/chart-geometry";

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
  withHandles: boolean;
}

function drawChannel(
  context: Context2D,
  xy: XY[],
  style: ShapeStyle,
  colors: DrawingColors,
): void {
  const [a, b, c] = xy;
  if (!a || !b || !c) return;
  const { shifted } = channelLines(a, b, c);
  const [s0, s1] = shifted;
  // Fill between the lines: a → b → shifted(b) → shifted(a).
  context.fillStyle = colors.fill;
  context.beginPath();
  context.moveTo(a.x, a.y);
  context.lineTo(b.x, b.y);
  context.lineTo(s1.x, s1.y);
  context.lineTo(s0.x, s0.y);
  context.closePath();
  context.fill();
  line(context, a, b, style.color);
  line(context, s0, s1, style.color);
  if (style.withHandles) {
    for (const point of xy) circle(context, point, HANDLE_RADIUS, colors.handle, colors.text);
  }
}

function drawFib(
  context: Context2D,
  visual: ShapeVisual,
  shape: ShapeInput,
  style: ShapeStyle,
  colors: DrawingColors,
  width: number,
  priceY: (price: number) => number,
): void {
  const [a, b] = visual.xy;
  if (!a || !b) return;
  // Levels are computed in price-space and only then converted to pixels.
  const p1 = shape.points[0];
  const p2 = shape.points[1];
  if (!p1 || !p2) return;
  line(context, a, b, style.color, 1);
  for (const level of fibLevels(p1, p2)) {
    const y = priceY(level.price);
    line(context, { x: 0, y }, { x: width, y }, style.color, 1);
    context.fillStyle = colors.text;
    context.font = "10px sans-serif";
    context.textAlign = "left";
    context.fillText(`${level.ratio}  ${level.price.toFixed(2)}`, 4, y - 3);
  }
  if (style.withHandles) {
    for (const point of visual.xy) circle(context, point, HANDLE_RADIUS, colors.handle, colors.text);
  }
}

export function drawShape(
  context: Context2D,
  visual: ShapeVisual,
  shape: ShapeInput,
  colors: DrawingColors,
  selectedId: string | null,
  width: number,
  priceY: (price: number) => number,
): void {
  const selected = visual.id !== "" && visual.id === selectedId;
  const style: ShapeStyle = {
    color: selected || shape.preview ? colors.selected : colors.line,
    withHandles: selected || shape.preview === true,
  };
  if (visual.collapsed) {
    drawCollapsed(context, visual.xy[0] ?? { x: 0, y: 0 }, style.color, colors.text);
    return;
  }
  if (visual.tool === "trendline") {
    const [a, b] = visual.xy;
    if (a && b) line(context, a, b, style.color);
    if (style.withHandles) {
      for (const point of visual.xy) circle(context, point, HANDLE_RADIUS, colors.handle, colors.text);
    }
  } else if (visual.tool === "channel") {
    drawChannel(context, visual.xy, style, colors);
  } else {
    drawFib(context, visual, shape, style, colors, width, priceY);
  }
}
