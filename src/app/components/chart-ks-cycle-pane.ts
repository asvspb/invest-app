/**
 * @fileoverview Чистый LWC-модуль нижней панели «Цикл КС (1→2→3)»: гистограмма скора
 * −100..+100, autoscale с удержанием [-40..+40], цвета фаз из CSS-токенов и точечное
 * обновление последнего бара живым тиком (TD-50: 0 вызовов setData).
 */

import { HistogramSeries, type AutoscaleInfoProvider, type IChartApi, type ISeriesApi, type Time } from "lightweight-charts";
import type { KsCyclePoint } from "@shared/ks-cycle-types";
import { hexToRgba } from "./chart-drawing-helpers";
import { readToken } from "./chart-theme";

/** Минимальный размах шкалы, чтобы нейтральные значения ±5 не растягивали панель. */
const AUTOSCALE_MIN = -40;
const AUTOSCALE_MAX = 40;
/** Прозрачность бара по ступеням каскада (1/3 → 2/3 → 3/3). */
const ALPHA_BY_CONFIRM: Record<number, number> = { 1: 0.40, 2: 0.68, 3: 0.95 };
/** Прозрачность бара расхождения. */
const DIVERGENCE_ALPHA = 0.75;
const SCORE_SCALE = 100;

export type KsCycleSeries = ISeriesApi<"Histogram">;

/** autoscaleInfoProvider: базовый размах не уже [-40..+40]. */
export function ksCycleAutoscale(): AutoscaleInfoProvider {
  return (baseImplementation) => {
    const base = baseImplementation();
    return {
      priceRange: {
        minValue: Math.min(base?.priceRange?.minValue ?? 0, AUTOSCALE_MIN),
        maxValue: Math.max(base?.priceRange?.maxValue ?? 0, AUTOSCALE_MAX),
      },
    };
  };
}

/** Цвет бара скора: смягчение/ужесточение по знаку, насыщенность по ступени каскада. */
export function ksCycleBarColor(point: KsCyclePoint | null): string {
  if (point === null || point.phase === "neutral" || point.phase === "insufficient_data") {
    return readToken("--color-text-muted");
  }
  if (point.phase === "divergence") return hexToRgba(readToken("--color-warning"), DIVERGENCE_ALPHA);
  const token = point.direction === "easing" ? "--color-success" : "--color-danger";
  const alpha = point.inOrder ? ALPHA_BY_CONFIRM[point.confirmCount] ?? 0.40 : 0.40;
  return hexToRgba(readToken(token), alpha);
}

/** Целочисленный формат оси скора: «+45», «−30», «0». */
export function ksCycleAxisFormat(price: number): string {
  const rounded = Math.round(price);
  if (rounded === 0) return "0";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded)}`;
}

/** Создание серии панели (гистограмма скора вокруг нулевой линии). */
export function createKsCycleSeries(chart: IChartApi, paneIndex: number): KsCycleSeries {
  return chart.addSeries(HistogramSeries, {
    base: 0,
    priceLineVisible: false,
    priceFormat: { type: "custom", formatter: ksCycleAxisFormat, minMove: 1 },
    autoscaleInfoProvider: ksCycleAutoscale(),
  }, paneIndex);
}

/** Точки → бары гистограммы (null = whitespace, фейковых нулей нет). */
export function toKsCycleHistData(rows: ReadonlyArray<KsCyclePoint | null>): Array<{ time: Time; value: number; color: string }> {
  const out: Array<{ time: Time; value: number; color: string }> = [];
  for (const point of rows) {
    if (point === null) continue;
    out.push({ time: point.date as Time, value: Math.round(point.score * SCORE_SCALE), color: ksCycleBarColor(point) });
  }
  return out;
}

/** Точечное обновление последнего бара живой точкой — series.update, без setData. */
export function updateKsCycleLastBar(series: KsCycleSeries, point: KsCyclePoint | null): void {
  if (point === null) return;
  series.update({ time: point.date as Time, value: Math.round(point.score * SCORE_SCALE), color: ksCycleBarColor(point) });
}
