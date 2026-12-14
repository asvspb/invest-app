/**
 * @fileoverview Theme colours of the channel trend indicator. The palette is read
 * from CSS tokens once per theme change and cached: the render loop must not hit
 * getComputedStyle per shape.
 */

import { readToken } from "./chart-theme";
import { selectChannelColor, type ChannelPalette } from "@shared/channel-trend";
import type { DrawingPoint } from "@shared/chart-geometry";

let palette: ChannelPalette | null = null;

/** Re-reads the trend tokens (call on theme change). */
export function refreshTrendPalette(): void {
  palette = {
    muted: readToken("--color-text-muted"),
    flat: readToken("--color-warning"),
    up: readToken("--color-success"),
    down: readToken("--color-danger"),
  };
}

function currentPalette(): ChannelPalette {
  if (!palette) refreshTrendPalette();
  return palette as ChannelPalette;
}

/**
 * Colour of a channel shape: a manual colour wins (the trend indicator is off),
 * otherwise the auto trend colour; null → the caller paints the neutral grey.
 */
export function channelShapeColor(
  points: readonly DrawingPoint[],
  manualColor: string | null | undefined,
): string | null {
  return selectChannelColor(points, manualColor ?? null, currentPalette());
}
