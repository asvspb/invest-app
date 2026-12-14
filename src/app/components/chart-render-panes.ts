/**
 * @fileoverview Хелперы нижних панелей «Графика» (obv / obv-icalc / rsi / rs) и RVOL-гистограммы.
 * Чистые функции над сериями LWC: создание набора серий, точечная заливка данных,
 * стили по токенам темы. Показ/скрытие панелей — только IPaneApi.setVisible (LWC v5).
 */

import { HistogramSeries, LineSeries, createSeriesMarkers, type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi, type LineStyle, type SeriesMarker, type Time } from "lightweight-charts";
import type { IndicatorPoint, RsPoint } from "@shared/indicators";
import type { RsiProPoint, VolumeProPoint } from "@shared/indicators-pro";
import type { ObvICalcResult } from "@shared/obv-icalc";
import { regimeColor, type LowerPaneKind } from "./chart-theme";

export interface VisibleRange { from: number; to: number; }

/**
 * Восстановить видимый логический диапазон после setData/setData([])/ensureLower (TD-56).
 * Не дёргает setVisibleLogicalRange, если диапазон не изменился; true — восстановление было.
 */
export function restoreVisibleRange(
  scale: { getVisibleLogicalRange(): VisibleRange | null; setVisibleLogicalRange(range: VisibleRange): void },
  prev: VisibleRange,
): boolean {
  const cur = scale.getVisibleLogicalRange();
  if (cur && Math.abs(cur.from - prev.from) < 1e-6 && Math.abs(cur.to - prev.to) < 1e-6) return false;
  scale.setVisibleLogicalRange({ from: prev.from, to: prev.to });
  return true;
}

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

/** Стиль серии панели по индексу (токены темы, без rightOffset/handleScroll). */
export function lowerPaneStyle(kind: LowerPaneKind, index: number): {
  color: string; lineWidth: 1 | 2; priceLineVisible: false;
  lineStyle?: LineStyle; priceFormat: { type: "volume" } | { type: "price"; precision: number; minMove: number };
} {
  const tokens = ["--color-secondary", "--color-warning", "--color-text-muted", "--color-text-muted"];
  const primary = kind === "obv-icalc" || kind === "rsi" ? "--color-primary" : tokens[0]!;
  const color = index === 0 ? primary : index === 1 ? tokens[1]! : tokens[2]!;
  const volumeFormat = { type: "volume" } as const;
  const priceFormat = { type: "price" as const, precision: 1, minMove: 0.1 };
  return {
    color, lineWidth: index === 0 ? 2 : 1, priceLineVisible: false,
    lineStyle: index >= 2 ? 2 : undefined,
    priceFormat: kind === "rsi" ? priceFormat : kind === "rs" ? priceFormat : volumeFormat,
  };
}

export interface LowerDataInput {
  obv: RsPoint[] | null;
  obvICalc: ObvICalcResult | null;
  obvFlowPct: boolean;
  rsi: RsiProPoint[] | null;
  /** Классический RS (пара IMOEX/RGBI) — режим rsMode === "classic". */
  rs: RsPoint[] | null;
  /** Pro Mansfield RS (акции MOEX с ленивым IMOEX) — режим rsMode === "mansfield". */
  mansfield: Array<{ date: string; mansfieldPct: number | null }> | null;
  rsMode: "mansfield" | "classic";
}

export interface LowerPaneState {
  lastICalc: ObvICalcResult | null;
  lastRsi: RsiProPoint[] | null;
}

/** SMA по числовому ряду (классический RS + SMA 50). */
function smaOf(points: RsPoint[], period: number): Array<{ date: string; value: number | null }> {
  const out: Array<{ date: string; value: number | null }> = [];
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    sum += points[i]!.value;
    if (i >= period) sum -= points[i - period]!.value;
    out.push({ date: points[i]!.date, value: i >= period - 1 ? sum / period : null });
  }
  return out;
}

function toLine(points: IndicatorPoint[]): Array<{ time: Time; value?: number }> {
  return points.map((p) => (p.value === null ? { time: p.date as Time } : { time: p.date as Time, value: p.value }));
}

/**
 * Точечная заливка данных панели. obv-icalc пересчитывается по ссылке результата
 * (меняется и от флагов), rsi — по ссылке ряда; остальные — при смене свечей.
 */
type RenderCandle = { date: string; open: number; high: number; low: number; close: number };

/** Смена тикера/TF (новый ряд) против живого тика (тот же ряд ± пара баров). */
export function seriesSignatureChanged(prev: RenderCandle[] | null, next: RenderCandle[]): boolean {
  if (!prev || prev.length === 0 || next.length === 0) return true;
  if (prev[0]?.date !== next[0]?.date || prev[0]?.open !== next[0]?.open) return true;
  return Math.abs(next.length - prev.length) > 2;
}

export function applyLowerPaneData(
  kind: LowerPaneKind,
  series: ISeriesApi<"Line">[],
  input: LowerDataInput,
  dataChanged: boolean,
  state: LowerPaneState,
  markers?: ISeriesMarkersPluginApi<Time>,
): void {
  if (kind === "obv-icalc") {
    const icalc = input.obvICalc!;
    // obvICalc — новый объект и при смене свечей, и при смене флагов (режим/инверсия): сравнение по ссылке.
    if (state.lastICalc === icalc && !dataChanged) return;
    state.lastICalc = icalc;
    series[0]!.setData(icalc.points.map((p) => ({ time: p.date as Time, value: p.value, color: regimeColor(p.regime) })));
    series[1]?.setData(toLine(icalc.points.map((p) => ({ date: p.date, value: p.ma }))));
    series[2]?.setData(toLine(icalc.points.map((p) => ({ date: p.date, value: p.bbUpper }))));
    series[3]?.setData(toLine(icalc.points.map((p) => ({ date: p.date, value: p.bbLower }))));
    markers?.setMarkers(icalc.divergences.map((d) => ({
      time: d.date as Time,
      position: d.kind === "bull" ? "belowBar" : "aboveBar", shape: d.kind === "bull" ? "arrowUp" : "arrowDown",
      color: regimeColor(d.kind === "bull" ? "breakout-up" : "breakout-down"), text: d.kind === "bull" ? "Bull" : "Bear",
    })));
    return;
  }
  if (kind === "rsi") {
    const rsi = input.rsi!;
    if (state.lastRsi === rsi && !dataChanged) return;
    state.lastRsi = rsi;
    series[0]!.setData(rsi.map((p) => (p.value === null ? { time: p.date as Time } : { time: p.date as Time, value: p.value })));
    series[1]?.setData(rsi.map((p) => (p.signal === null ? { time: p.date as Time } : { time: p.date as Time, value: p.signal })));
    return;
  }
  // Панель rs: серия 0 — гистограмма Mansfield (цвет по знаку), 1 — классический RS, 2 — SMA 50.
  const classic = input.rsMode === "classic";
  const mansfield = input.mansfield ?? [];
  const pos = readTokenSafe("--color-success"), neg = readTokenSafe("--color-danger");
  series[0]?.applyOptions({ visible: !classic });
  (series[0] as unknown as { setData(data: unknown[]): void }).setData(mansfield.flatMap((p) =>
    (p.mansfieldPct === null ? [] : [{ time: p.date as Time, value: p.mansfieldPct, color: p.mansfieldPct >= 0 ? pos : neg }])));
  const rsPoints = classic ? input.rs ?? [] : [];
  series[1]?.applyOptions({ visible: classic, color: readTokenSafe("--color-fetch"), lineWidth: 2 });
  series[1]?.setData(rsPoints.map((p) => ({ time: p.date as Time, value: p.value })));
  series[2]?.applyOptions({ visible: classic, color: readTokenSafe("--color-warning"), lineWidth: 1 });
  series[2]?.setData(classic ? toLine(smaOf(rsPoints, 50)) : []);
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
      const up = "--color-success", down = "--color-danger", mut = "--color-text-muted";
      histogram.setData(points.map((p) => {
        const strong = readTokenSafe(p.isUp ? up : down);
        const faint = readTokenSafe(mut);
        const color = p.tier === "high" ? strong : p.tier === "low" ? faint : withAlpha(strong, 0.55);
        return { time: p.date as Time, value: p.volume, color };
      }));
      base.setData(points.filter((p) => p.base !== null).map((p) => ({ time: p.date as Time, value: p.base! })));
    },
    dispose(): void {
      chart.removeSeries(histogram);
      chart.removeSeries(base);
    },
  };
}

function readTokenSafe(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888888";
}

function withAlpha(hex: string, alpha: number): string {
  if (!hex.startsWith("#") || hex.length < 7) return hex;
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}


/** ISO-дата времени кроссхейра: LWC отдаёт строку или BusinessDay-объект. */
export function extractIsoTime(time: Time | undefined): string | null {
  if (typeof time === "string") return time;
  if (typeof time === "object" && time !== null) {
    const day = time as { year?: unknown; month?: unknown; day?: unknown };
    if (typeof day.year === "number" && typeof day.month === "number" && typeof day.day === "number") {
      return [day.year, String(day.month).padStart(2, "0"), String(day.day).padStart(2, "0")].join("-");
    }
  }
  return null;
}

/** Синхронизация price-линий панели: снять старые, создать по уровням. */
export function syncPriceLines(
  series: ISeriesApi<"Line">,
  current: ReturnType<ISeriesApi<"Line">["createPriceLine"]>[],
  levels: number[],
  color: string,
): ReturnType<ISeriesApi<"Line">["createPriceLine"]>[] {
  for (const line of current) series.removePriceLine(line);
  return levels.map((price) => series.createPriceLine({ price, color, lineWidth: 1, lineStyle: 3, axisLabelVisible: false }));
}

/** Создание/обновление оверлей-линий pane 0 по ключам (скрытие — без removeSeries). */
export function syncOverlays(
  chart: IChartApi,
  slots: Map<import("./chart-theme").OverlayKey, import("./chart-theme").OverlaySlot>,
  overlays: Array<import("./chart-theme").OverlaySlot["key"] extends never ? never : { key: import("./chart-theme").OverlayKey; points: IndicatorPoint[]; style?: import("./chart-theme").OverlayThemeStyle }>,
  dataChanged: boolean,
): void {
  const active = new Set(overlays.map((item) => item.key));
  for (const item of overlays) {
    let slot = slots.get(item.key);
    if (!slot) {
      slot = { key: item.key, series: chart.addSeries(LineSeries, { crosshairMarkerVisible: false, priceLineVisible: false, visible: false }, 0), loaded: false };
      slots.set(item.key, slot);
    }
    slot.style = item.style;
    if (!slot.loaded || dataChanged) { slot.series.setData(toLine(item.points)); slot.loaded = true; }
    slot.series.applyOptions({
      visible: true,
      ...(item.style?.color ? { color: item.style.color } : {}),
      ...(item.style?.lineWidth ? { lineWidth: item.style.lineWidth } : {}),
    });
  }
  for (const slot of slots.values()) {
    if (active.has(slot.key)) continue;
    // Выключенный индикатор: сначала чистим данные (иначе шкала времени хранит
    // даты прошлого тикера/TF), потом прячем серию.
    if (slot.loaded) {
      slot.series.setData([]);
      slot.loaded = false;
    }
    slot.series.applyOptions({ visible: false });
  }
}

export type { SeriesMarker, Time };
export { createSeriesMarkers };
