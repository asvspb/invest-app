/**
 * @fileoverview Canvas rendering of chart drawings (trendline / channel / fib) in
 * media coordinates — HiDPI-safe: the target scales the context, we draw in CSS px.
 */

type Context2D = CanvasRenderingContext2D;

import { formatChartUnitValue } from "@shared/synthetic-series";
import { readToken } from "./chart-theme";
import { FIB_BAND_WIDTH, fibLevels, type ChartDrawingTool, type DrawingPoint, type XY } from "@shared/chart-geometry";
import { FILL_ALPHA, hexToRgba } from "./chart-drawing-helpers";
import { channelShapeColor } from "./chart-trend-colors";
import { currentChartSettings } from "./useChartSettings";
import { PROJECTION_FILL_SCALE, withProjectionSplit, type ProjectionBounds } from "./chart-projection-clip";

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
  fillOpacity?: number | null;
  preview?: boolean;
}

/** Projected (pixel) shape from the last draw — the base for hit tests. */
export interface ShapeVisual {
  id: string;
  tool: ChartDrawingTool;
  xy: XY[];
  collapsed: boolean;
  /** Channel only: the parallel line, already shifted in the price domain. */
  channelShifted?: [XY, XY];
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

/** TD-60-центр настроек: каскад ширины линии per-tool (settings.drawings), локально на рендере. */
function defaultWidth(tool: ChartDrawingTool): number {
  const key = tool === "fib" ? "fib" : tool === "channel" ? "channel" : "trend";
  return currentChartSettings().drawings[key]?.lineWidth ?? LINE_WIDTH;
}

function drawHandles(context: Context2D, xy: XY[], colors: DrawingColors): void {
  for (const point of xy) circle(context, point, HANDLE_RADIUS, colors.handle, colors.text);
}

function drawChannel(
  context: Context2D,
  visual: ShapeVisual,
  style: ShapeStyle,
  colors: DrawingColors,
): void {
  const xy = visual.xy;
  const [a, b, c] = xy;
  if (!a) return;
  if (!b) {
    if (style.withHandles) drawHandles(context, xy, colors);
    return;
  }
  if (!c || !visual.channelShifted) {
    line(context, a, b, style.color, style.lineWidth);
    if (style.withHandles) drawHandles(context, xy, colors);
    return;
  }
  const [s0, s1] = visual.channelShifted;
  // Fill between the lines: a → b → shifted(b) → shifted(a).
  context.fillStyle = style.fill;
  context.beginPath();
  context.moveTo(a.x, a.y);
  context.lineTo(b.x, b.y);
  context.lineTo(s1.x, s1.y);
  context.lineTo(s0.x, s0.y);
  context.closePath();
  context.fill();
  const borderW = style.lineWidth > LINE_WIDTH ? 2 : 1;
  line(context, a, b, style.color, borderW);
  line(context, s0, s1, style.color, borderW);
  const mid0 = { x: (a.x + s0.x) / 2, y: (a.y + s0.y) / 2 };
  const mid1 = { x: (b.x + s1.x) / 2, y: (b.y + s1.y) / 2 };
  context.setLineDash([4, 4]);
  line(context, mid0, mid1, style.color, 1);
  context.setLineDash([]);
  if (style.withHandles) drawHandles(context, xy, colors);
}

export function fibZoneColor(ratio: number, flipped: boolean): string {
  const r = flipped ? 1 - ratio : ratio;
  if (r >= 0.95) return readToken("--color-success");
  if (r >= 0.605) return `color-mix(in srgb, ${readToken("--color-success")} 55%, ${readToken("--color-surface")})`;
  if (r > 0.38) return `color-mix(in srgb, ${readToken("--color-warning")} 80%, ${readToken("--color-surface")})`;
  if (r >= 0.15) return `color-mix(in srgb, ${readToken("--color-danger")} 55%, ${readToken("--color-surface")})`;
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
    const span = maxY - minY;
    const toStop = (y: number): number => Math.min(1, Math.max(0, (y - minY) / span));
    for (const r of rows) grad.addColorStop(toStop(r.y), r.color);
    const r61 = rows.find((r) => Math.abs((flipped ? 1 - r.ratio : r.ratio) - 0.61) < 0.02);
    const r38 = rows.find((r) => Math.abs((flipped ? 1 - r.ratio : r.ratio) - 0.377) < 0.02);
    const r50 = rows.find((r) => Math.abs(r.ratio - 0.5) < 0.02);
    if (r61 && r38 && r50) {
      const p61 = toStop(r61.y);
      const p38 = toStop(r38.y);
      grad.addColorStop(Math.min(1, Math.max(0, p61 + (p38 - p61) * 0.1)), r50.color);
      grad.addColorStop(Math.min(1, Math.max(0, p38 - (p38 - p61) * 0.1)), r50.color);
    }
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
    context.fillText(`${ratioText} (${formatChartUnitValue(r.price, "")})`, bandLeft - 6, r.y);
  }
  context.textBaseline = "alphabetic";
  if (style.withHandles) drawHandles(context, visual.xy, colors);
}

function drawBody(
  context: Context2D,
  visual: ShapeVisual,
  shape: ShapeInput,
  style: ShapeStyle,
  colors: DrawingColors,
  priceY: (price: number) => number | null,
): void {
  if (visual.tool === "trendline") {
    const [a, b] = visual.xy;
    if (a && b) line(context, a, b, style.color, style.lineWidth);
  } else if (visual.tool === "channel") {
    drawChannel(context, visual, style, colors);
  } else {
    drawFib(context, visual, shape, style, colors, priceY);
  }
}

export function drawShape(
  context: Context2D,
  visual: ShapeVisual,
  shape: ShapeInput,
  colors: DrawingColors,
  selectedId: string | null,
  priceY: (price: number) => number | null,
  projection?: ProjectionBounds,
): void {
  const selected = visual.id !== "" && visual.id === selectedId;
  const isChannel = shape.tool === "channel";
  const manualColor = shape.color ?? null;
  // Auto trend colour of the channel (manual colour wins); null → neutral grey.
  const autoColor = isChannel && !manualColor ? channelShapeColor(shape.points, null) : null;
  const defaultColor = isChannel ? readToken("--color-text-muted") : colors.line;
  const color = manualColor ?? autoColor ?? (shape.preview ? colors.selected : defaultColor);
  const alpha = shape.fillOpacity ?? FILL_ALPHA;
  const style: ShapeStyle = {
    color,
    fill: manualColor || autoColor
      ? hexToRgba(color, alpha)
      : isChannel ? hexToRgba(defaultColor, alpha) : colors.fill,
    lineWidth: selected ? SELECTED_LINE_WIDTH : defaultWidth(shape.tool),
    withHandles: selected || shape.preview === true,
  };
  if (visual.collapsed) {
    drawCollapsed(context, visual.xy[0] ?? { x: 0, y: 0 }, style.color, colors.text);
    return;
  }
  const bodyStyle: ShapeStyle = { ...style, withHandles: false };
  const pokingRight = projection !== undefined
    && (visual.tool === "trendline" || visual.tool === "channel")
    && visual.xy.some((pt) => pt.x > projection.lastBarX + 1);
  if (projection && pokingRight) {
    // Факт (x <= lastBarX): обычный стиль; проекция (x > lastBarX): пунктир + приглушённая заливка.
    withProjectionSplit(context, projection, () => drawBody(context, visual, shape, bodyStyle, colors, priceY),
      () => {
        const projStyle: ShapeStyle = { ...bodyStyle, fill: hexToRgba(color, alpha * PROJECTION_FILL_SCALE) };
        drawBody(context, visual, shape, projStyle, colors, priceY);
      });
    if (style.withHandles) drawHandles(context, visual.xy, colors);
    return;
  }
  drawBody(context, visual, shape, bodyStyle, colors, priceY);
  if (style.withHandles) drawHandles(context, visual.xy, colors);
}
