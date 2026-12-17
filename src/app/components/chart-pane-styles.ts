/**
 * @fileoverview Стили нижних панелей, price-линий и RVOL-гистограммы с учётом
 * settings.display (Этап 3, spec-chart-settings-stage3). Инварианты LWC v5:
 * priceLines переиспользуются через applyOptions (0 дублей), HistogramSeries
 * перекрашивается перекладкой данных с сохранением visibleRange. Отображение —
 * через currentChartSettings(). Разгрузка chart-render-panes.ts (Этап 3A).
 */

import { HistogramSeries, LineSeries, type IChartApi, type ISeriesApi, type LineStyle, type Time } from "lightweight-charts";
import type { VolumeProPoint } from "@shared/indicators-pro";
import { hexToRgba } from "./chart-drawing-helpers";
import { readToken, type LowerPaneKind } from "./chart-theme";
import { currentChartSettings } from "./useChartSettings";
import type { ChartDisplaySettings, ChartLineDash } from "@shared/chart-settings-display";

type PriceLine = ReturnType<ISeriesApi<"Line">["createPriceLine"]>;

/** Цвет настройки или «Авто» (токен темы). */
export function displayColor(custom: string | null | undefined, token: string): string {
  return custom ?? readToken(token);
}

/** Кастомный цвет серии (index 0 — основная, 1 — сигнальная/MA), иначе null = токен. */
function paneLineColor(kind: LowerPaneKind, index: number, display: ChartDisplaySettings): string | null {
  if (index === 0) {
    if (kind === "obv-icalc") return display.obv.lineColor;
    if (kind === "rsi") return display.rsi.lineColor;
    if (kind === "rs") return display.rs.classicColor;
    return null;
  }
  if (index === 1) {
    if (kind === "obv-icalc") return display.obv.maColor;
    if (kind === "rsi") return display.rsi.signalColor;
    return null;
  }
  return null;
}

/** Кастомная толщина основной линии панели, иначе null = дефолт lowerPaneStyle. */
function paneLineWidth(kind: LowerPaneKind, display: ChartDisplaySettings): number | null {
  if (kind === "obv-icalc") return display.obv.lineWidth;
  if (kind === "rsi") return display.rsi.lineWidth;
  if (kind === "rs") return display.rs.lineWidth;
  return null;
}

/** Секция display с гарантией дефолтов (старый v1 без display). */
export function currentDisplay(): ChartDisplaySettings {
  return currentChartSettings().display ?? {
    supertrend: { bullColor: null, bearColor: null, lineWidth: 2, lineStyle: "solid" },
    donchian: { entryColor: null, exitColor: null, lineWidth: 1, exitLineStyle: "dashed" },
    bb: { lineColor: null, lineWidth: 1, lineStyle: "solid" },
    volume: { upColor: null, downColor: null },
    obv: { lineColor: null, maColor: null, bandColor: null, lineWidth: 2, showBands: true, showZones: true },
    rsi: { lineColor: null, signalColor: null, lineWidth: 2, showZones: true, zoneLineStyle: "dashed" },
    rs: { posColor: null, negColor: null, classicColor: null, smaColor: null, lineWidth: 2, showZeroLine: true },
    rvwap: { color: null, lineWidth: 2, showBand1: true, showBand2: true },
  };
}

/** Даш-стиль настройки → LWC LineStyle (0 solid, 1 dotted, 2 dashed). */
export function dashToLwcStyle(dash: ChartLineDash | undefined): 0 | 1 | 2 {
  return dash === "dotted" ? 1 : dash === "dashed" ? 2 : 0;
}

/**
 * Синхронизация price-линий с кешем: существующие линии обновляются applyOptions
 * (0 дублей, 0 removePriceLine), лишние снимаются, недостающие создаются.
 */
export function syncPriceLinesStyled(
  series: ISeriesApi<"Line">,
  current: PriceLine[],
  levels: number[],
  color: string,
  showZones: boolean,
  lineStyle?: number,
): PriceLine[] {
  const visible = showZones ? levels : [];
  const created: PriceLine[] = [];
  for (let i = 0; i < Math.max(current.length, visible.length); i += 1) {
    if (i >= visible.length) {
      if (current[i]) series.removePriceLine(current[i]!);
      continue;
    }
    const options = { price: visible[i]!, color, lineVisible: true, axisLabelVisible: false, ...(lineStyle !== undefined ? { lineStyle } : {}) };
    if (current[i]) current[i]!.applyOptions(options);
    else created.push(series.createPriceLine(options));
  }
  return [...created, ...current.slice(visible.length)];
}

/**
 * Цвет баров RVOL-гистограммы (3 уровня прозрачности) с учётом settings.display:
 * tier high → сильный цвет, mid → α 0.55, low → α 0.25; без кастома — токены темы.
 */
export function volumeBarColor(
  isUp: boolean,
  tier: "high" | "mid" | "low",
  display: ChartDisplaySettings | undefined,
): string {
  const custom = isUp ? display?.volume.upColor : display?.volume.downColor;
  if (custom) {
    const alpha = tier === "high" ? 1 : tier === "mid" ? 0.55 : 0.25;
    return hexToRgba(custom, alpha);
  }
  const strong = readToken(isUp ? "--color-success" : "--color-danger");
  if (tier === "high") return strong;
  if (tier === "mid") return hexToRgba(strong, 0.55);
  return readToken("--color-text-muted");
}

/** Цвета гистограммы Mansfield RS (положительный/отрицательный) с учётом display. */
export function mansfieldBarColors(display: ChartDisplaySettings | undefined): { pos: string; neg: string } {
  return {
    pos: displayColor(display?.rs.posColor, "--color-success"),
    neg: displayColor(display?.rs.negColor, "--color-danger"),
  };
}

// ——— Перенесено из chart-render-panes.ts (разгрузка Этапа 3A) ———

/** Сколько серий в панели: obv-icalc = линия+EMA+BB±, rsi = RSI+EMA9, остальные — одна. */
export function lowerSeriesCount(kind: LowerPaneKind): number {
  return kind === "obv-icalc" ? 4 : kind === "rsi" ? 2 : kind === "rs" ? 3 : 1;
}

/** Уровни панели Mansfield RS — только 0. */
export function rsPaneLevels(rsMode: "mansfield" | "classic"): number[] {
  return rsMode === "mansfield" ? [0] : [];
}

/** Линии-уровни панели (создаются как priceLine, снимаются при смене режима). */
export function lowerPaneLevels(kind: LowerPaneKind, obvFlowPct: boolean): number[] {
  if (kind === "rsi") return [70, 50, 30];
  if (obvFlowPct && kind === "obv-icalc") return [0, 25, -25];
  return [];
}

/** Стиль серии панели по индексу (каскад: settings.display → токен темы). */
export function lowerPaneStyle(kind: LowerPaneKind, index: number): {
  color: string; lineWidth: 1 | 2; priceLineVisible: false;
  lineStyle?: LineStyle; priceFormat: { type: "volume" } | { type: "price"; precision: number; minMove: number };
} {
  const display = currentDisplay();
  const tokens = ["--color-secondary", "--color-warning", "--color-text-muted", "--color-text-muted"];
  const primary = kind === "obv-icalc" || kind === "rsi" ? "--color-primary" : tokens[0]!;
  const auto = index === 0 ? primary : index === 1 ? tokens[1]! : tokens[2]!;
  const color = paneLineColor(kind, index, display) ?? auto;
  const customWidth = paneLineWidth(kind, display);
  const lineWidth = ((index === 0 && customWidth) ? customWidth : index === 0 ? 2 : 1) as 1 | 2;
  const volumeFormat = { type: "volume" } as const;
  const priceFormat = { type: "price" as const, precision: 1, minMove: 0.1 };
  return {
    color, lineWidth, priceLineVisible: false,
    lineStyle: index >= 2 ? 2 : undefined,
    priceFormat: kind === "rsi" ? priceFormat : kind === "rs" ? priceFormat : volumeFormat,
  };
}



/** RVOL-гистограмма + линия устойчивой базы на pane 0 (шкала "volume", нижние 18 %). */
export interface VolumeHandle {
  apply(points: VolumeProPoint[] | null, dataChanged: boolean): void;
  dispose(): void;
}

export function createVolumeHandle(chart: IChartApi): VolumeHandle {
  const histogram = chart.addSeries(HistogramSeries, { priceScaleId: "volume", priceLineVisible: false, lastValueVisible: false }, 0);
  const base = chart.addSeries(LineSeries, { lineWidth: 1, priceScaleId: "volume", priceLineVisible: false, crosshairMarkerVisible: false, lastValueVisible: false }, 0);
  chart.priceScale("volume").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  let lastPoints: VolumeProPoint[] | null = null;
  let loaded = false;
  return {
    apply(points, dataChanged): void {
      if (points === null) {
        // Выключенный объём: сначала чистим данные, потом прячем серии.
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
      if (loaded && !dataChanged && points === lastPoints) return;
      lastPoints = points;
      loaded = true;
      histogram.setData(points.map((p) => {
        const tier = p.tier === "high" ? "high" : p.tier === "low" ? "low" : "mid";
        return { time: p.date as Time, value: p.volume, color: volumeBarColor(p.isUp, tier, currentDisplay()) };
      }));
      base.setData(points.filter((p) => p.base !== null).map((p) => ({ time: p.date as Time, value: p.base! })));
    },
    dispose(): void {
      chart.removeSeries(histogram);
      chart.removeSeries(base);
    },
  };
}
