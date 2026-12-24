/**
 * @fileoverview Точечная синхронизация series-primitive Volume Profile:
 * attach/detach без дублей при смене основного ряда (свечи ↔ линия).
 */

import type { ISeriesPrimitive, Time } from "lightweight-charts";

export interface PrimitiveSeries {
  attachPrimitive(primitive: ISeriesPrimitive<Time>): void;
  detachPrimitive(primitive: ISeriesPrimitive<Time>): void;
}

export function syncVpPrimitive(
  series: PrimitiveSeries,
  current: ISeriesPrimitive<Time> | null,
  next: ISeriesPrimitive<Time> | null,
): ISeriesPrimitive<Time> | null {
  if (next === current) return current;
  if (current) series.detachPrimitive(current);
  if (next) series.attachPrimitive(next);
  return next;
}
