/**
 * @fileoverview LWC v5 series primitive авто-«Фибоначчи» (ТЗ spec-chart-auto-fib +
 * правка владельца 25.12.2026): визуал повторяет drawFib ручного fib-инструмента —
 * вертикальная градиентная полоса FIB_BAND_WIDTH на x = startDate, короткие линии
 * уровней только внутри полосы, подписи «0,61 (цена)» слева от полосы (right-align).
 * zOrder bottom, autoscaleInfo → null (ось цены не двигается), TD-50: только requestUpdate.
 */

import type {
  IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, Logical,
  PrimitivePaneViewZOrder, SeriesAttachedParameter, Time,
} from "lightweight-charts";
import { formatChartUnitValue } from "@shared/synthetic-series";
import { FIB_BAND_WIDTH } from "@shared/chart-geometry";
import type { AutoFibResult } from "@shared/chart-auto-fib";
import { fibZoneColor } from "./chart-drawing-render";

interface AutoFibBandRow {
  ratio: number;
  price: number;
  y: number;
  color: string;
}

const BAND_ALPHA = 0.55;
const LABEL_GAP_PX = 6;
const RATIO_SHELF_EPS = 0.02;
const SHELF_BLEND = 0.1;

class AutoFibRenderer implements IPrimitivePaneRenderer {
  constructor(private readonly owner: AutoFibPrimitive) {}

  draw(target: Parameters<IPrimitivePaneRenderer["draw"]>[0]): void {
    const param = this.owner.param;
    const result = this.owner.result;
    if (!param || !result) return;
    const startX = resolveStartX(param, result);
    if (startX === null) return;
    target.useMediaCoordinateSpace(({ context }) => {
      drawAutoFibBand(context, param, result, startX);
    });
  }
}

/** X старта сетки: timeToCoordinate → timeToIndex + целый logicalToCoordinate → range fallback. */
function resolveStartX(param: SeriesAttachedParameter<Time>, result: AutoFibResult): number | null {
  const scale = param.chart.timeScale();
  const direct = scale.timeToCoordinate(result.startDate as Time);
  if (direct !== null) return direct as unknown as number;
  const idx = scale.timeToIndex(result.startDate as Time, true);
  if (idx !== null) {
    const coord = scale.logicalToCoordinate(Math.trunc(idx) as unknown as Logical);
    if (coord !== null) return coord as unknown as number;
  }
  const range = scale.getVisibleLogicalRange();
  if (!range) return null;
  if (result.startIndex < range.from) return -1; // старт прокручен влево — полоса прилипает к краю
  return null; // сетка правее видимой области — чистый пропуск
}

function projectRows(param: SeriesAttachedParameter<Time>, result: AutoFibResult): AutoFibBandRow[] {
  const flipped = result.direction === "up"; // up: p1 = low, p2 = high → p2.price > p1.price
  const rows: AutoFibBandRow[] = [];
  for (const level of result.levels) {
    const y = param.series.priceToCoordinate(level.price);
    if (y === null || !Number.isFinite(y)) continue;
    rows.push({ ratio: level.ratio, price: level.price, y, color: fibZoneColor(level.ratio, flipped) });
  }
  return rows;
}

function drawAutoFibBand(
  context: CanvasRenderingContext2D,
  param: SeriesAttachedParameter<Time>,
  result: AutoFibResult,
  startX: number,
): void {
  const rows = projectRows(param, result);
  if (rows.length === 0) return;
  const bandLeft = startX - FIB_BAND_WIDTH / 2;
  const bandRight = startX + FIB_BAND_WIDTH / 2;
  const ys = rows.map((r) => r.y);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  context.save();
  try {
    if (maxY > minY) fillBandGradient(context, rows, result.direction === "up", bandLeft, minY, maxY);
    context.font = "10px sans-serif";
    context.textAlign = "right";
    context.textBaseline = "middle";
    for (const row of rows) {
      drawLevelLine(context, row, bandLeft, bandRight);
      context.fillStyle = row.color;
      const ratioText = String(row.ratio).replace(".", ",");
      context.fillText(`${ratioText} (${formatChartUnitValue(row.price, "")})`, bandLeft - LABEL_GAP_PX, row.y);
    }
    context.textBaseline = "alphabetic";
  } finally {
    context.restore();
  }
}

/** Линейный градиент полосы с «полкой» 0.5 между уровнями 0.61 и 0.377 (как в drawFib). */
function fillBandGradient(
  context: CanvasRenderingContext2D, rows: AutoFibBandRow[], flipped: boolean,
  bandLeft: number, minY: number, maxY: number,
): void {
  const grad = context.createLinearGradient(0, minY, 0, maxY);
  const span = maxY - minY;
  const toStop = (y: number): number => Math.min(1, Math.max(0, (y - minY) / span));
  for (const row of rows) grad.addColorStop(toStop(row.y), row.color);
  const norm = (row: AutoFibBandRow): number => (flipped ? 1 - row.ratio : row.ratio);
  const r61 = rows.find((r) => Math.abs(norm(r) - 0.61) < RATIO_SHELF_EPS);
  const r38 = rows.find((r) => Math.abs(norm(r) - 0.377) < RATIO_SHELF_EPS);
  const r50 = rows.find((r) => Math.abs(r.ratio - 0.5) < RATIO_SHELF_EPS);
  if (r61 && r38 && r50) {
    const p61 = toStop(r61.y);
    const p38 = toStop(r38.y);
    grad.addColorStop(Math.min(1, Math.max(0, p61 + (p38 - p61) * SHELF_BLEND)), r50.color);
    grad.addColorStop(Math.min(1, Math.max(0, p38 - (p38 - p61) * SHELF_BLEND)), r50.color);
  }
  context.globalAlpha = BAND_ALPHA;
  context.fillStyle = grad;
  context.fillRect(bandLeft, minY, FIB_BAND_WIDTH, maxY - minY);
  context.globalAlpha = 1;
}

function drawLevelLine(context: CanvasRenderingContext2D, row: AutoFibBandRow, bandLeft: number, bandRight: number): void {
  context.strokeStyle = row.color;
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(bandLeft, Math.round(row.y) + 0.5);
  context.lineTo(bandRight, Math.round(row.y) + 0.5);
  context.stroke();
}

class AutoFibPaneView implements IPrimitivePaneView {
  private readonly rendererInstance: AutoFibRenderer;
  constructor(owner: AutoFibPrimitive) { this.rendererInstance = new AutoFibRenderer(owner); }
  zOrder(): PrimitivePaneViewZOrder { return "bottom"; }
  renderer(): IPrimitivePaneRenderer { return this.rendererInstance; }
}

export class AutoFibPrimitive implements ISeriesPrimitive<Time> {
  param: SeriesAttachedParameter<Time> | null = null;
  result: AutoFibResult | null = null;
  private readonly paneView = new AutoFibPaneView(this);
  private readonly paneViewsCache: readonly IPrimitivePaneView[] = [this.paneView];

  attached(param: SeriesAttachedParameter<Time>): void { this.param = param; }
  detached(): void { this.param = null; }
  autoscaleInfo(): null { return null; }
  paneViews(): readonly IPrimitivePaneView[] { return this.paneViewsCache; }

  /** Обновление сетки: только requestUpdate — никогда series.setData (TD-50). */
  setState(result: AutoFibResult | null): void {
    this.result = result;
    this.param?.requestUpdate();
  }
}
