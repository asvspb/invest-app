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
import { fractionalLogical, isCollapsedDrawing, type DrawingPoint, type XY } from "@shared/chart-geometry";
import {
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
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const { series } = param;
      const priceY = (price: number): number => series.priceToCoordinate(price) ?? 0;
      this.owner.visuals.forEach((visual, i) => {
        const shape = this.owner.shapes[i];
        if (shape) drawShape(context, visual, shape, this.owner.colors, this.owner.selectedId, mediaSize.width, priceY);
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
        collapsed: first !== undefined && second !== undefined && isCollapsedDrawing(first.x, second.x),
      };
    });
  }

  hitTest(x: number, y: number): PrimitiveHoveredItem | null {
    const id = this.hitShape(x, y) ?? this.hitHandle(x, y)?.id;
    return id ? { cursorStyle: "pointer", externalId: id, zOrder: "top" } : null;
  }

  /** Anchor under the cursor: `{ id, index }` within HIT_RADIUS, selected shape first. */
  hitHandle(x: number, y: number): { id: string; index: number } | null {
    const ordered = [...this.visuals].sort(
      (a, b) => Number(b.id === this.selectedId) - Number(a.id === this.selectedId),
    );
    for (const visual of ordered) {
      if (visual.collapsed) continue;
      const index = visual.xy.findIndex((p) => Math.hypot(p.x - x, p.y - y) <= HIT_RADIUS);
      if (index >= 0) return { id: visual.id, index };
    }
    return null;
  }

  /** Shape whose line is under the cursor (drawings only, never the preview). */
  hitShape(x: number, y: number): string | null {
    for (const visual of this.visuals) {
      const [a, b] = visual.xy;
      if (visual.id !== "" && a && b && distanceToSegment(x, y, a, b) <= LINE_HIT_TOLERANCE) {
        return visual.id;
      }
    }
    return null;
  }
}
