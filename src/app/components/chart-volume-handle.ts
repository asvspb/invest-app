/**
 * @fileoverview RVOL-гистограмма + линия устойчивой базы на pane 0 (шкала
 * "volume", нижние 18 %). Вынесено из chart-pane-styles.ts. Режимы display:
 * «volume» (сырой объём + base) и «rvol» (кратности × с потолком 5× и
 * референсами 1×/1.8×). Живой тик — строго точечно через histogram.update /
 * base.update (TD-50: 0 setData).
 */

import {
  HistogramSeries, LineSeries, LineStyle,
  type AutoscaleInfo, type AutoscaleInfoProvider, type IChartApi, type Time,
} from "lightweight-charts";
import type { VolumeProPoint } from "@shared/indicators-pro";
import type { ChartVolumeDisplayMode } from "@shared/chart-settings-display";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import { currentDisplay, volumeBarColor } from "./chart-pane-styles";
import { readToken } from "./chart-theme";

export const RVOL_VISUAL_CAP = 5.0;
const RVOL_REF_LOW = 1.0;
const RVOL_REF_HIGH = 1.8;
const RVOL_SCALE_MIN_MAX = 2.2;

export interface VolumeHandle {
  apply(points: VolumeProPoint[] | null, dataChanged: boolean): void;
  /** Точечное обновление последнего бара (живой тик; 0 setData). */
  updateLast(point: VolumeProPoint | null, tf?: ChartTimeframe): void;
  applyTheme(): void;
  dispose(): void;
}

function tierKey(p: VolumeProPoint): "high" | "mid" | "low" {
  return p.tier === "high" ? "high" : p.tier === "low" ? "low" : "mid";
}

function displayRvolOf(p: VolumeProPoint): number {
  if (p.isIncomplete === true && p.paceRvol !== null && p.paceRvol !== undefined) return p.paceRvol;
  return p.rvol ?? 0;
}

function barValue(p: VolumeProPoint, mode: ChartVolumeDisplayMode): number {
  return mode === "rvol" ? Math.min(displayRvolOf(p), RVOL_VISUAL_CAP) : p.volume;
}

const rvolAutoscale: AutoscaleInfoProvider = (original): AutoscaleInfo | null => {
  const info = original();
  if (info === null) return null;
  const max = Math.max(info.priceRange?.maxValue ?? 0, RVOL_SCALE_MIN_MAX);
  return { priceRange: { minValue: 0, maxValue: max }, ...(info.margins ? { margins: info.margins } : {}) };
};

export function createVolumeHandle(chart: IChartApi): VolumeHandle {
  const histogram = chart.addSeries(HistogramSeries, { priceScaleId: "volume", priceLineVisible: false, lastValueVisible: false }, 0);
  const base = chart.addSeries(LineSeries, {
    lineWidth: 1, priceScaleId: "volume", priceLineVisible: false,
    crosshairMarkerVisible: false, lastValueVisible: false,
    color: readToken("--color-text-muted"),
  }, 0);
  chart.priceScale("volume").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  const refLow = histogram.createPriceLine({
    price: RVOL_REF_LOW, color: readToken("--color-text-muted"), lineWidth: 1,
    lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: "1×", lineVisible: false,
  });
  const refHigh = histogram.createPriceLine({
    price: RVOL_REF_HIGH, color: readToken("--color-warning"), lineWidth: 1,
    lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: "1.8×", lineVisible: false,
  });
  let lastPoints: VolumeProPoint[] | null = null;
  let lastMode: ChartVolumeDisplayMode | null = null;
  let loaded = false;

  const modeNow = (): ChartVolumeDisplayMode => currentDisplay().volume.mode;

  /** true — режим сменился (нужна полная перекладка данных). */
  function applyMode(mode: ChartVolumeDisplayMode): boolean {
    if (lastMode === mode) return false;
    lastMode = mode;
    const rvol = mode === "rvol";
    base.applyOptions({ visible: !rvol });
    histogram.applyOptions({ autoscaleInfoProvider: rvol ? rvolAutoscale : null });
    refLow.applyOptions({ lineVisible: rvol, color: readToken("--color-text-muted") });
    refHigh.applyOptions({ lineVisible: rvol, color: readToken("--color-warning") });
    chart.priceScale("volume").applyOptions({ autoScale: true });
    return true;
  }

  function updatePoint(point: VolumeProPoint, mode: ChartVolumeDisplayMode): void {
    if (point.hasVolume === false) {
      histogram.update({ time: point.date as Time });
      return;
    }
    histogram.update({
      time: point.date as Time,
      value: barValue(point, mode),
      color: volumeBarColor(point.isUp, tierKey(point), currentDisplay()),
    });
    if (mode === "volume" && point.base !== null) base.update({ time: point.date as Time, value: point.base });
  }

  function setAll(points: VolumeProPoint[], mode: ChartVolumeDisplayMode): void {
    histogram.setData(points.map((p) => {
      if (p.hasVolume === false) return { time: p.date as Time };
      return {
        time: p.date as Time,
        value: barValue(p, mode),
        color: volumeBarColor(p.isUp, tierKey(p), currentDisplay()),
      };
    }));
    if (mode === "volume") {
      base.setData(points.map((p) => (p.hasVolume === false || p.base === null
        ? { time: p.date as Time }
        : { time: p.date as Time, value: p.base })));
    } else base.setData([]);
  }

  function syncLastPoints(point: VolumeProPoint): void {
    if (!lastPoints) return;
    const last = lastPoints[lastPoints.length - 1];
    if (!last) return;
    if (point.date === last.date) lastPoints = [...lastPoints.slice(0, -1), point];
    else if (point.date > last.date) lastPoints = [...lastPoints, point];
  }

  return {
    apply(points, dataChanged): void {
      const mode = modeNow();
      if (points === null || points.length === 0) {
        if (loaded) {
          histogram.setData([]);
          base.setData([]);
        }
        histogram.applyOptions({ visible: false });
        base.applyOptions({ visible: false });
        refLow.applyOptions({ lineVisible: false });
        refHigh.applyOptions({ lineVisible: false });
        lastPoints = null;
        lastMode = null;
        loaded = false;
        return;
      }
      histogram.applyOptions({ visible: true });
      base.applyOptions({ visible: mode === "volume" });
      const modeChanged = applyMode(mode);
      if (loaded && !dataChanged && !modeChanged) {
        if (points === lastPoints) return;
        const prev = lastPoints;
        lastPoints = points;
        const point = points[points.length - 1];
        if (point && prev && (prev.length === points.length || points.length === prev.length + 1)) {
          updatePoint(point, mode);
          return;
        }
      }
      lastPoints = points;
      loaded = true;
      setAll(points, mode);
    },
    updateLast(point, tf): void {
      void tf;
      if (!point || !loaded || !lastPoints) return;
      const last = lastPoints[lastPoints.length - 1];
      if (!last || point.date < last.date) return;
      updatePoint(point, modeNow());
      syncLastPoints(point);
    },
    applyTheme(): void {
      base.applyOptions({ color: readToken("--color-text-muted") });
      refLow.applyOptions({ color: readToken("--color-text-muted") });
      refHigh.applyOptions({ color: readToken("--color-warning") });
    },
    dispose(): void {
      chart.removeSeries(histogram);
      chart.removeSeries(base);
    },
  };
}
