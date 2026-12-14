/**
 * @fileoverview Assembly of a drawing's style_json (colour + fill opacity).
 * Kept out of the SFC/composable: the rules must be testable and never wipe a
 * setting the user has not touched (clearing the colour keeps the opacity).
 */

import { parseDrawingColor, parseDrawingOpacity } from "@shared/chart-geometry";

/** style_json for a drawing; null when neither colour nor opacity is set. */
export function buildDrawingStyle(color: string | null, fillOpacity: number | null): string | null {
  const style: { color?: string; fillOpacity?: number } = {};
  if (color) style.color = color;
  if (fillOpacity !== null && fillOpacity !== undefined) style.fillOpacity = fillOpacity;
  return Object.keys(style).length === 0 ? null : JSON.stringify(style);
}

/** The colour of a drawing (null = auto). */
export function drawingColor(styleJson: string | null): string | null {
  return parseDrawingColor(styleJson);
}

/** The fill opacity of a drawing (null = default). */
export function drawingOpacity(styleJson: string | null): number | null {
  return parseDrawingOpacity(styleJson);
}
