/**
 * @fileoverview RVOL-гистограмма + линия устойчивой базы на pane 0 (шкала
 * "volume", нижние 18 %). Вынесено из chart-pane-styles.ts. Живой тик —
 * строго точечно через histogram.update/base.update (TD-50: 0 setData).
 */

import { HistogramSeries, LineSeries, type IChartApi, type Time } from "lightweight-charts";
import type { VolumeProPoint } from "@shared/indicators-pro";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import { currentDisplay, volumeBarColor } from "./chart-pane-styles";
import { readToken } from "./chart-theme";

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

export function createVolumeHandle(chart: IChartApi): VolumeHandle {
  const histogram = chart.addSeries(HistogramSeries, { priceScaleId: "volume", priceLineVisible: false, lastValueVisible: false }, 0);
  const base = chart.addSeries(LineSeries, {
    lineWidth: 1, priceScaleId: "volume", priceLineVisible: false,
    crosshairMarkerVisible: false, lastValueVisible: false,
    color: readToken("--color-text-muted"),
  }, 0);
  chart.priceScale("volume").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  let lastPoints: VolumeProPoint[] | null = null;
  let loaded = false;

  function updatePoint(point: VolumeProPoint): void {
    histogram.update({
      time: point.date as Time,
      value: point.volume,
      color: volumeBarColor(point.isUp, tierKey(point), currentDisplay()),
    });
    if (point.base !== null) base.update({ time: point.date as Time, value: point.base });
  }

  function setAll(points: VolumeProPoint[]): void {
    histogram.setData(points.map((p) => ({
      time: p.date as Time,
      value: p.volume,
      color: volumeBarColor(p.isUp, tierKey(p), currentDisplay()),
    })));
    base.setData(points.filter((p) => p.base !== null).map((p) => ({ time: p.date as Time, value: p.base! })));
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
      if (points === null) {
        if (loaded) {
          histogram.setData([]);
          base.setData([]);
        }
        histogram.applyOptions({ visible: false });
        base.applyOptions({ visible: false });
        lastPoints = null;
        loaded = false;
        return;
      }
      histogram.applyOptions({ visible: true });
      base.applyOptions({ visible: true });
      if (loaded && !dataChanged) {
        if (points === lastPoints) return;
        const prev = lastPoints;
        lastPoints = points;
        const point = points[points.length - 1];
        if (point && prev && (prev.length === points.length || points.length === prev.length + 1)) {
          updatePoint(point);
          return;
        }
      }
      lastPoints = points;
      loaded = true;
      setAll(points);
    },
    updateLast(point, tf): void {
      void tf;
      if (!point || !loaded || !lastPoints) return;
      const last = lastPoints[lastPoints.length - 1];
      if (!last || point.date < last.date) return;
      updatePoint(point);
      syncLastPoints(point);
    },
    applyTheme(): void {
      base.applyOptions({ color: readToken("--color-text-muted") });
    },
    dispose(): void {
      chart.removeSeries(histogram);
      chart.removeSeries(base);
    },
  };
}
