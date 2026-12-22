/**
 * @fileoverview Идемпотентная подгонка видимого диапазона графика (история +
 * 25% под проекции, TD-54/55) без fitContent/rightOffset. Вынесено из
 * useChartRender.ts для бюджета строк.
 */

import type { IChartApi, Time } from "lightweight-charts";
import { calendarStepDays, computeFitLogicalRange } from "@shared/chart-drawings-projection";

export interface FitController {
  fitWithMargin(): void;
  cancel(): void;
}

export function createFitController(
  getChart: () => IChartApi | null,
  getCandles: () => Array<{ date: string }> | null,
  wrap?: (fn: () => void) => void,
): FitController {
  let fitRaf: number | null = null;

  function fitWithMargin(): void {
    if (fitRaf !== null) { cancelAnimationFrame(fitRaf); fitRaf = null; }
    const applyFit = (): void => {
      fitRaf = null;
      const sc = getChart()?.timeScale();
      const candles = getCandles();
      if (!sc || !candles || candles.length === 0) return;
      const width = sc.width();
      if (width <= 0) { fitRaf = requestAnimationFrame(applyFit); return; }
      const dates = candles.map((c) => c.date);
      const firstIdx = sc.timeToIndex(dates[0] as Time, true) ?? 0;
      const lastIdx = sc.timeToIndex(dates[dates.length - 1] as Time, true) ?? candles.length - 1;
      const range = computeFitLogicalRange(firstIdx, lastIdx, width, calendarStepDays(dates));
      if (range) {
        const applyRange = (): void => sc.setVisibleLogicalRange(range);
        if (wrap) wrap(applyRange); else applyRange();
      }
    };
    applyFit();
  }

  function cancel(): void {
    if (fitRaf !== null) { cancelAnimationFrame(fitRaf); fitRaf = null; }
  }

  return { fitWithMargin, cancel };
}
