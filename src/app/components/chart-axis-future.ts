/**
 * @fileoverview Контроллер future-axis: whitespace-серия в pane 0 продолжает ось
 * времени будущими месяцами/годами. Значений у точек нет — цена и автошкала не
 * двигаются, тики оси подписывают будущее (FIX NOW #2: синхрон по dataChanged,
 * трим при первом живом баре нового торгового дня).
 */

import { LineSeries, type IChartApi, type ISeriesApi, type Time } from "lightweight-charts";
import { futureAxisDates } from "@shared/chart-drawings-projection";
import type { ChartTimeframe } from "@shared/candles-aggregate";

export interface FutureAxisController {
  /** Полная пересборка ряда (смена тикера/TF/данных). */
  sync(barDates: readonly string[], tf: ChartTimeframe): void;
  /** Первый живой бар нового торгового дня: точки ≤ barDate снимаются; true — серия менялась. */
  trimPast(barDate: string): boolean;
  dispose(): void;
}

export function createFutureAxis(chart: IChartApi): FutureAxisController {
  const series: ISeriesApi<"Line"> = chart.addSeries(
    LineSeries, { priceLineVisible: false, lastValueVisible: false }, 0,
  );
  let cached: string[] = [];
  let lastDataDate = "";

  return {
    sync(barDates, tf) {
      cached = futureAxisDates(barDates, tf);
      lastDataDate = barDates[barDates.length - 1] ?? "";
      series.setData(cached.map((t) => ({ time: t as Time })));
    },
    trimPast(barDate) {
      if (!lastDataDate || barDate <= lastDataDate) return false;
      const kept = cached.filter((d) => d > barDate);
      if (kept.length === cached.length) {
        lastDataDate = barDate;
        return false;
      }
      cached = kept;
      series.setData(cached.map((t) => ({ time: t as Time })));
      lastDataDate = barDate;
      return true;
    },
    dispose() {
      cached = [];
      // Сама серия живёт на chart: удаление графика убирает её (dispose рендера).
    },
  };
}
