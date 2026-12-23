/**
 * @fileoverview Native Lightweight Charts v5 primitive for chart drawings
 * (trendline / channel / fib). Shapes are stored in (time, price) and projected onto
 * the bars of the current timeframe on every draw, so geometry survives D/W/M/Y.
 */

import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  PrimitiveHoveredItem,
  SeriesAttachedParameter,
  Time,
} from "lightweight-charts";
import {
  channelLines,
  channelShiftDomain,
  fibLevels,
  hitFibBand,
  isCollapsedDrawing,
  pointInParallelogram,
  type DrawingPoint,
  type XY,
} from "@shared/chart-geometry";
import { projectTimeToX } from "@shared/chart-drawings-projection";
import type { ChartTimeframe } from "@shared/candles-aggregate";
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
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const { series } = param;
      const priceY = (price: number): number | null => {
        if (!Number.isFinite(price) || (!this.owner.allowNegative && price <= 0)) return null;
        return series.priceToCoordinate(price);
      };
      const lastDate = this.owner.lastBarDate;
      const lastBarX = lastDate ? param.chart.timeScale().timeToCoordinate(lastDate as Time) : null;
      const projection = lastBarX === null
        ? undefined
        : { lastBarX, width: mediaSize.width, height: mediaSize.height };
      this.owner.visuals.forEach((visual, i) => {
        const shape = this.owner.shapes[i];
        if (shape) drawShape(context, visual, shape, this.owner.colors, this.owner.selectedId, priceY, projection);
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
  /** Синтетические спреды (SYN:ZCYC_10Y2Y) допускают price <= 0; включается через setShapes. */
  allowNegative = false;

  private readonly paneView = new DrawingsPaneView(this);
  private shapesList: ShapeInput[] = [];
  private barDates: readonly string[] = [];
  private timeframe: ChartTimeframe = "D";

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

  /** Current bar step — the bucket of a bar depends on it (D/W/M/Y). */
  /** Дата последнего бара ряда: граница «факт / проекция» для пунктира. */
  get lastBarDate(): string | null {
    return this.barDates.length > 0 ? (this.barDates[this.barDates.length - 1] as string) : null;
  }

  setTimeframe(timeframe: ChartTimeframe): void {
    this.timeframe = timeframe;
    this.requestRedraw();
  }

  setShapes(shapes: ShapeInput[], allowNegative: boolean = this.allowNegative): void {
    this.shapesList = shapes;
    this.allowNegative = allowNegative;
    this.requestRedraw();
  }

  get shapes(): ShapeInput[] {
    return this.shapesList;
  }

  requestRedraw(): void {
    this.param?.requestUpdate();
  }

  /**
   * (time, price) → pixel. The time is projected onto the scale by its own value,
   * so a drawing does not depend on the index space of the series.
   */
  project(point: DrawingPoint): XY | null {
    if (!this.param) return null;
    const scale = this.param.chart.timeScale();
    const x = projectTimeToX(point.time, this.barDates, scale, this.timeframe);
    const y = this.param.series.priceToCoordinate(point.price);
    return x === null || y === null ? null : { x, y };
  }

  /**
   * Endpoints of the parallel line of a channel: the shift is counted in the price
   * domain, so the price levels of the channel survive a change of the timeframe.
   * A degenerate base line (same time) falls back to the pixel shift.
   */
  private channelShifted(shape: ShapeInput, xy: XY[]): [XY, XY] | undefined {
    const [p1, p2, p3] = shape.points;
    const [a, b, c] = xy;
    if (!p1 || !p2 || !p3 || !a || !b || !c) return undefined;
    const shift = channelShiftDomain(p1, p2, p3);
    if (!shift) return channelLines(a, b, c).shifted;
    const series = this.param?.series;
    if (!series) return undefined;
    const y0 = series.priceToCoordinate(shift.s0.price);
    const y1 = series.priceToCoordinate(shift.s1.price);
    if (y0 === null || y1 === null) return undefined;
    return [{ x: a.x, y: y0 }, { x: b.x, y: y1 }];
  }

  refresh(): void {
    this.visuals = this.shapesList.map((shape) => {
      const projected = shape.points.map((p) => this.project(p));
      const xy = projected.filter((p): p is XY => p !== null);
      const first = xy[0];
      const second = xy[1];
      const channelShifted = shape.tool === "channel" ? this.channelShifted(shape, xy) : undefined;
      return {
        id: shape.id, tool: shape.tool, xy, channelShifted,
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
    if (visual.tool !== "fib" && distanceToSegment(x, y, a, b) <= LINE_HIT_TOLERANCE) return true;
    if (visual.tool === "channel" && c && visual.channelShifted) {
      const [s0, s1] = visual.channelShifted;
      if (distanceToSegment(x, y, s0, s1) <= LINE_HIT_TOLERANCE) return true;
      return pointInParallelogram(x, y, a, b, s1, s0);
    }
    if (visual.tool === "fib" && shape && this.param) {
      const [p1, p2] = shape.points;
      if (!p1 || !p2) return false;
      const series = this.param.series;
      const levelYs: number[] = [];
      for (const level of fibLevels(p1, p2)) {
        if (!Number.isFinite(level.price) || (!this.allowNegative && level.price <= 0)) continue;
        const ly = series.priceToCoordinate(level.price);
        if (ly !== null) levelYs.push(ly);
      }
      return hitFibBand(x, y, a.x, levelYs, LINE_HIT_TOLERANCE);
    }
    return false;
  }

  /** Shape under the cursor (drawings only, never the preview). Topmost first: last drawn wins. */
  hitShape(x: number, y: number): string | null {
    for (let i = this.visuals.length - 1; i >= 0; i -= 1) {
      const visual = this.visuals[i]!;
      if (visual.id === "") continue;
      if (this.hitsShape(visual, this.shapesList.find((s) => s.id === visual.id), x, y)) return visual.id;
    }
    return null;
  }
}
