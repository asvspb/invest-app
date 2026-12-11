/**
 * @fileoverview Native Lightweight Charts v5 primitive for chart drawings
 * (trendline / channel / fib). Shapes are stored in (time, price) and projected onto
 * the bars of the current timeframe on every draw, so geometry survives D/W/M/Y.
 */

import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  Logical,
  PrimitiveHoveredItem,
  SeriesAttachedParameter,
  Time,
} from "lightweight-charts";
import {
  channelLines,
  fibLevels,
  fractionalLogical,
  isCollapsedDrawing,
  pointInParallelogram,
  type DrawingPoint,
  type XY,
} from "@shared/chart-geometry";
import {
  COLLAPSED_MARKER_RADIUS,
  distanceToSegment,
  drawShape,
  type DrawingColors,
  type ShapeInput,
  type ShapeVisual,
} from "./chart-drawing-render";

const HIT_RADIUS = 10;
const LINE_HIT_TOLERANCE = 5;

type RenderTarget = Parameters<IPrimitivePaneRenderer["draw"]>[0];

/** Draws every shape; geometry is recomputed here (the scale is final at draw time). */
class DrawingsRenderer implements IPrimitivePaneRenderer {
  constructor(private readonly owner: DrawingsPrimitive) {}

  draw(target: RenderTarget): void {
    const param = this.owner.param;
    if (!param) return;
    this.owner.refresh();
    target.useMediaCoordinateSpace(({ context }) => {
      const { series } = param;
      const priceY = (price: number): number | null => series.priceToCoordinate(price);
      this.owner.visuals.forEach((visual, i) => {
        const shape = this.owner.shapes[i];
        if (shape) drawShape(context, visual, shape, this.owner.colors, this.owner.selectedId, priceY);
      });
    });
  }
}

class DrawingsPaneView implements IPrimitivePaneView {
  private readonly rendererInstance: DrawingsRenderer;

  constructor(owner: DrawingsPrimitive) {
    this.rendererInstance = new DrawingsRenderer(owner);
  }

  renderer(): IPrimitivePaneRenderer {
    return this.rendererInstance;
  }
}

/** One primitive on the candle series renders all drawings of the current ticker. */
export class DrawingsPrimitive implements ISeriesPrimitive<Time> {
  param: SeriesAttachedParameter<Time> | null = null;
  visuals: ShapeVisual[] = [];
  colors: DrawingColors = {
    line: "transparent", fill: "transparent", handle: "transparent",
    selected: "transparent", text: "transparent",
  };
  /** Selected (editable) shape id; the preview has id "". */
  selectedId: string | null = null;

  private readonly paneView = new DrawingsPaneView(this);
  private shapesList: ShapeInput[] = [];
  private barDates: readonly string[] = [];

  attached(param: SeriesAttachedParameter<Time>): void {
    this.param = param;
  }

  detached(): void {
    this.param = null;
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [this.paneView];
  }

  setBars(barDates: readonly string[]): void {
    this.barDates = barDates;
    this.requestRedraw();
  }

  setShapes(shapes: ShapeInput[]): void {
    this.shapesList = shapes;
    this.requestRedraw();
  }

  get shapes(): ShapeInput[] {
    return this.shapesList;
  }

  requestRedraw(): void {
    this.param?.requestUpdate();
  }

  /**
   * Fractional logical index → x. LWC's `logicalToCoordinate` is not reliable for
   * fractional input, so x is interpolated between the neighbouring whole indexes.
   */
  private logicalToX(logical: number): number | null {
    const lo = Math.floor(logical);
    const hi = Math.ceil(logical);
    const scale = this.param?.chart.timeScale();
    if (!scale) return null;
    const xLo = scale.logicalToCoordinate(lo as Logical);
    const xHi = scale.logicalToCoordinate(hi as Logical);
    if (xLo === null) return xHi;
    if (xHi === null || lo === hi) return xLo;
    return xLo + (xHi - xLo) * (logical - lo);
  }

  /** (time, price) → fractional logical index → x; price → y. */
  project(point: DrawingPoint): XY | null {
    if (!this.param) return null;
    const x = this.logicalToX(fractionalLogical(this.barDates, point.time));
    const y = this.param.series.priceToCoordinate(point.price);
    return x === null || y === null ? null : { x, y };
  }

  refresh(): void {
    this.visuals = this.shapesList.map((shape) => {
      const projected = shape.points.map((p) => this.project(p));
      const xy = projected.filter((p): p is XY => p !== null);
      const first = xy[0];
      const second = xy[1];
      return {
        id: shape.id, tool: shape.tool, xy,
        collapsed: !shape.preview && first !== undefined && second !== undefined && isCollapsedDrawing(first.x, second.x),
      };
    });
  }

  hitTest(x: number, y: number): PrimitiveHoveredItem | null {
    const id = this.hitShape(x, y) ?? this.hitHandle(x, y)?.id;
    return id ? { cursorStyle: "pointer", externalId: id, zOrder: "top" } : null;
  }

  /**
   * Anchor under the cursor within HIT_RADIUS. Only the selected shape has
   * handles: a scroll gesture next to an unselected shape must not start a drag.
   */
  hitHandle(x: number, y: number): { id: string; index: number } | null {
    if (this.selectedId === null) return null;
    const visual = this.visuals.find((v) => v.id === this.selectedId);
    if (!visual || visual.collapsed) return null;
    const index = visual.xy.findIndex((p) => Math.hypot(p.x - x, p.y - y) <= HIT_RADIUS);
    return index >= 0 ? { id: visual.id, index } : null;
  }

  /** Hit on one shape: base line, parallel channel line, fib levels or the collapsed marker. */
  private hitsShape(visual: ShapeVisual, shape: ShapeInput | undefined, x: number, y: number): boolean {
    const [a, b, c] = visual.xy;
    if (!a || !b) return false;
    if (visual.collapsed) return Math.hypot(a.x - x, a.y - y) <= COLLAPSED_MARKER_RADIUS + LINE_HIT_TOLERANCE;
    if (distanceToSegment(x, y, a, b) <= LINE_HIT_TOLERANCE) return true;
    if (visual.tool === "channel" && c) {
      const [s0, s1] = channelLines(a, b, c).shifted;
      if (distanceToSegment(x, y, s0, s1) <= LINE_HIT_TOLERANCE) return true;
      return pointInParallelogram(x, y, a, b, s1, s0);
    }
    if (visual.tool === "fib" && shape && this.param) {
      const [p1, p2] = shape.points;
      if (!p1 || !p2) return false;
      return fibLevels(p1, p2).some(
        (level) => level.price > 0 && Math.abs((this.param?.series.priceToCoordinate(level.price) ?? NaN) - y) <= LINE_HIT_TOLERANCE,
      );
    }
    return false;
  }

  /** Shape under the cursor (drawings only, never the preview). */
  hitShape(x: number, y: number): string | null {
    for (const visual of this.visuals) {
      if (visual.id === "") continue;
      if (this.hitsShape(visual, this.shapesList.find((s) => s.id === visual.id), x, y)) return visual.id;
    }
    return null;
  }
}
