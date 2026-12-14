/**
 * @fileoverview Разделение фигуры на «факт» (по барам) и «проекцию» (правее
 * последнего бара): проекция рисуется пунктиром с приглушённой заливкой.
 */

type Context2D = CanvasRenderingContext2D;

/** Границы «факт / проекция»: часть фигуры правее последнего бара — пунктир. */
export interface ProjectionBounds {
  lastBarX: number;
  width: number;
  height: number;
}

export const PROJECTION_DASH: [number, number] = [6, 4];
export const PROJECTION_FILL_SCALE = 0.6;

/**
 * Рисует фигуру двумя проходами: левую часть (x <= lastBarX) как есть,
 * правую — пунктиром. Клипы снимаются в finally, пунктир сбрасывается.
 */
export function withProjectionSplit(
  context: Context2D,
  bounds: ProjectionBounds,
  paintFact: () => void,
  paintProjection: () => void,
): void {
  const clip = (x0: number, w: number, paint: () => void): void => {
    context.save();
    context.beginPath();
    context.rect(x0, 0, Math.max(0, w), bounds.height);
    context.clip();
    try { paint(); } finally { context.restore(); context.setLineDash([]); }
  };
  clip(0, bounds.lastBarX, paintFact);
  clip(bounds.lastBarX, bounds.width - bounds.lastBarX, () => {
    context.setLineDash(PROJECTION_DASH);
    paintProjection();
  });
}
