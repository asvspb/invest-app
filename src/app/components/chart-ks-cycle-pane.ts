/**
 * @fileoverview Чистый LWC-модуль нижней панели «Цикл КС (1→2→3)»: гистограмма скора
 * −100..+100, autoscale с удержанием [-40..+40], сборка баров через SSOT
 * toKsCycleHistBars (ks-cycle-align: пропуск insufficient_data, P2-A) и точечное
 * обновление последнего бара живым тиком (TD-50: 0 вызовов setData).
 */

import { HistogramSeries, type AutoscaleInfoProvider, type IChartApi, type ISeriesApi, type Time } from "lightweight-charts";
import { isRenderableKsCyclePoint, ksCycleBarColorOf, toKsCycleHistBars, type KsCycleBarPalette } from "@shared/ks-cycle-align";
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

/** Цвет по базовому токену с прозрачностью ступени каскада. */
function stageColor(token: string, confirm: 1 | 2 | 3): string {
  return hexToRgba(readToken(token), ALPHA_BY_CONFIRM[confirm] ?? 0.40);
}

/** Палитра баров из токенов темы: смягчение = красный (падение КС), ужесточение = зелёный (рост КС) — инверсия по решению владельца; расхождение янтарное. */
function ksCyclePalette(): KsCycleBarPalette {
  return {
    muted: readToken("--color-text-muted"),
    warning: hexToRgba(readToken("--color-warning"), DIVERGENCE_ALPHA),
    easing: [stageColor("--color-danger", 1), stageColor("--color-danger", 2), stageColor("--color-danger", 3)],
    tightening: [stageColor("--color-success", 1), stageColor("--color-success", 2), stageColor("--color-success", 3)],
    divergence: hexToRgba(readToken("--color-warning"), DIVERGENCE_ALPHA),
  };
}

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

/** Цвет бара скора: neutral — muted, divergence — warning, фазы — по ступени каскада. */
export function ksCycleBarColor(point: KsCyclePoint | null): string {
  if (point === null) return readToken("--color-text-muted");
  return ksCycleBarColorOf(point, ksCyclePalette());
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

/**
 * Точки → бары гистограммы через SSOT (ks-cycle-align): неревдерабельные точки
 * (null и insufficient_data) пропускаются — 0 нулевых баров до 2021 г. и 0 открытия
 * пустой панели при отказе 2 из 3 рядов (P2-A, TD-78 #4).
 */
export function toKsCycleHistData(rows: ReadonlyArray<KsCyclePoint | null>): Array<{ time: Time; value: number; color: string }> {
  return toKsCycleHistBars(rows, ksCyclePalette()).map((bar) => ({ ...bar, time: bar.time as Time }));
}

/** Точечное обновление последнего бара живой точкой — series.update, без setData. */
export function updateKsCycleLastBar(series: KsCycleSeries, point: KsCyclePoint | null): void {
  if (point === null || !isRenderableKsCyclePoint(point)) return;
  // Вертикальная инверсия (решение владельца): смягчение — вниз, ужесточение — вверх (симметрично истории).
  const sign = point.direction === "easing" ? -1 : point.direction === "tightening" ? 1 : 0;
  const value = Math.abs(Math.round(point.score * SCORE_SCALE)) * sign;
  series.update({ time: point.date as Time, value, color: ksCycleBarColor(point) });
}
