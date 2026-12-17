/**
 * @fileoverview LWC v5-менеджер Pro Rolling VWAP: 5 LineSeries на pane 0
 * (RVWAP/TWAP, ±1σ, ±2σ). Создание ленивое; выключенный слой чистит данные
 * setData([]) и прячет серии. Стили — из settings.display.rvwap (0 периодов).
 */

import { LineSeries, LineStyle, type IChartApi, type ISeriesApi, type Time } from "lightweight-charts";
import type { RvwapPoint } from "@shared/chart-rvwap";
import { hexToRgba } from "./chart-drawing-helpers";
import { currentDisplay, displayColor } from "./chart-pane-styles";

type Line = ISeriesApi<"Line">;

const LINE_TOKEN = "--color-primary";
const BULL_TOKEN = "--color-success";
const BEAR_TOKEN = "--color-danger";
const BAND1_ALPHA = 0.55;
const BAND2_ALPHA = 0.5;
const SERIES_COUNT = 5;

export interface RvwapHandle {
  apply(points: RvwapPoint[] | null, force: boolean): void;
  dispose(chart: IChartApi): void;
}

function toLineData(points: RvwapPoint[], pick: (p: RvwapPoint) => number | null): Array<{ time: Time; value: number }> {
  const out: Array<{ time: Time; value: number }> = [];
  for (const p of points) {
    const value = pick(p);
    if (value !== null) out.push({ time: p.date as Time, value });
  }
  return out;
}

export function createRvwapOverlay(chart: IChartApi): RvwapHandle {
  const series: Line[] = [];
  let last: RvwapPoint[] | null = null;

  function ensure(): void {
    if (series.length > 0) return;
    for (let i = 0; i < SERIES_COUNT; i += 1) {
      series.push(chart.addSeries(LineSeries, {
        lineWidth: 1, priceLineVisible: false, lastValueVisible: i === 0,
        crosshairMarkerVisible: false, visible: false,
      }, 0));
    }
  }

  function clear(): void {
    series.forEach((s) => { s.setData([]); s.applyOptions({ visible: false }); });
    last = null;
  }

  function applyStyles(): void {
    const display = currentDisplay().rvwap;
    const lineColor = displayColor(display.color, LINE_TOKEN);
    const bull = displayColor(null, BULL_TOKEN);
    const bear = displayColor(null, BEAR_TOKEN);
    series[0]!.applyOptions({ color: lineColor, lineWidth: display.lineWidth as 1 | 2 | 3 | 4, lineStyle: LineStyle.Solid });
    const bandStyle = { lineWidth: 1 as const, lineStyle: LineStyle.Dashed };
    series[1]!.applyOptions({ ...bandStyle, color: hexToRgba(lineColor, BAND1_ALPHA) });
    series[2]!.applyOptions({ ...bandStyle, color: hexToRgba(lineColor, BAND1_ALPHA) });
    series[3]!.applyOptions({ lineWidth: 1, lineStyle: LineStyle.Dotted, color: hexToRgba(bear, BAND2_ALPHA) });
    series[4]!.applyOptions({ lineWidth: 1, lineStyle: LineStyle.Dotted, color: hexToRgba(bull, BAND2_ALPHA) });
  }

  return {
    apply(points, force): void {
      if (!points) {
        if (series.length > 0) clear();
        return;
      }
      ensure();
      const display = currentDisplay().rvwap;
      if (points === last && !force) return;
      last = points;
      applyStyles();
      series[0]!.applyOptions({ visible: true });
      series[0]!.setData(toLineData(points, (p) => p.value));
      series[1]!.applyOptions({ visible: display.showBand1 });
      series[2]!.applyOptions({ visible: display.showBand1 });
      series[1]!.setData(display.showBand1 ? toLineData(points, (p) => p.upper1) : []);
      series[2]!.setData(display.showBand1 ? toLineData(points, (p) => p.lower1) : []);
      if (display.showBand2) {
        series[3]!.applyOptions({ visible: true });
        series[4]!.applyOptions({ visible: true });
        series[3]!.setData(toLineData(points, (p) => p.upper2));
        series[4]!.setData(toLineData(points, (p) => p.lower2));
      } else {
        series[3]!.applyOptions({ visible: false });
        series[4]!.applyOptions({ visible: false });
        series[3]!.setData([]);
        series[4]!.setData([]);
      }
    },
    dispose(ch): void {
      for (const s of series) ch.removeSeries(s);
      series.length = 0;
      last = null;
    },
  };
}
