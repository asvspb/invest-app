/**
 * @fileoverview Данные нижних панелей «Графика» (obv / obv-icalc / rsi / rs) — точечная
 * заливка, сигнатуры рядов, синхронизация оверлеев pane 0. Стили панелей/priceLines/
 * RVOL-гистограммы — в chart-pane-styles.ts (разгрузка Этапа 3).
 */

import { createSeriesMarkers, type HistogramData, type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi, type SeriesMarker, type Time } from "lightweight-charts";
import { LineSeries } from "lightweight-charts";
import type { IndicatorPoint, RsPoint } from "@shared/indicators";
import type { RsiProPoint } from "@shared/indicators-pro";
import type { ObvICalcResult } from "@shared/obv-icalc";
import type { MacroHistPoint } from "@shared/ks-expect-indicator";
import { isMacroPaneKind, type MacroPaneKind } from "@shared/macro-hist-specs";
import { regimeColor, type LowerPaneKind } from "./chart-theme";
import { mansfieldBarColors, displayColor, currentDisplay, macroHistBarColor, type LowerSlot } from "./chart-pane-styles";
import { isRenderableKsCyclePoint } from "@shared/ks-cycle-align";
import { toKsCycleHistData, updateKsCycleLastBar } from "./chart-ks-cycle-pane";
import type { KsCyclePoint } from "@shared/ks-cycle-types";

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
  /** Макро-гистограммы «к MA200» по видам панелей (ключ = MacroPaneKind). */
  macroPanes: Partial<Record<MacroPaneKind, MacroHistPoint[]>>;
  /** Цикл КС (1→2→3), выровненный на бары тикера; null = выключен/нет данных. */
  ksCycle: Array<KsCyclePoint | null> | null;
}

export interface LowerPaneState {
  lastICalc: ObvICalcResult | null;
  lastRsi: RsiProPoint[] | null;
  /** Последние уложенные ряды макро-гистограмм (сравнение по ссылке). */
  lastMacro: Partial<Record<MacroPaneKind, MacroHistPoint[]>>;
  /** Последний уложенный ряд «Цикла КС» (сравнение по ссылке). */
  lastKsCycle: Array<KsCyclePoint | null> | null;
}

/** P2-A/TD-78 #4: панель «Цикл КС» открывается только при рендерабельных точках. */
export function hasRenderableKsCycle(rows: ReadonlyArray<KsCyclePoint | null> | null | undefined): boolean {
  return Boolean(rows?.some(isRenderableKsCyclePoint));
}

/** Даты предыдущего тикера не остаются в скрытых сериях нижних панелей (смена тикера/TF). */
export function clearSlotSeries(slots: readonly LowerSlot[], kinds: readonly LowerPaneKind[]): void {
  for (const slot of slots) {
    slot.loaded = false;
    slot.series.forEach((s, j) => { if (j > 0 || !kinds.includes(slot.kind)) s.setData([]); });
  }
}

/** Точечный update последнего бара панели «Цикл КС» (TD-50: без setData и сброса масштаба). */
export function updateKsCycleSlot(slots: readonly LowerSlot[], point: KsCyclePoint | null): void {
  const slot = slots.find((item) => item.kind === "ks-cycle");
  if (slot) updateKsCycleLastBar(slot.series[0] as ISeriesApi<"Histogram">, point);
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
    const display = currentDisplay();
    series[0]?.applyOptions({ color: displayColor(display.obv.lineColor, "--color-primary"), lineWidth: display.obv.lineWidth as 1 | 2 | 3 | 4 });
    series[1]?.applyOptions({ color: displayColor(display.obv.maColor, "--color-warning") });
    series[2]?.applyOptions({ color: displayColor(display.obv.bandColor, "--color-text-muted"), visible: display.obv.showBands });
    series[3]?.applyOptions({ color: displayColor(display.obv.bandColor, "--color-text-muted"), visible: display.obv.showBands });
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
  if (isMacroPaneKind(kind)) {
    const rows = input.macroPanes[kind] ?? [];
    if (state.lastMacro[kind] === rows && !dataChanged) return;
    state.lastMacro[kind] = rows;
    const macroBars: HistogramData<Time>[] = rows.flatMap((p) =>
      (p.hist === null ? [] : [{ time: p.date as Time, value: p.hist, color: macroHistBarColor(p.hist, p.strengthening) }]));
    series[0]?.setData(macroBars);
    return;
  }
  if (kind === "ks-cycle") {
    const rows = input.ksCycle ?? [];
    if (state.lastKsCycle === rows && !dataChanged) return;
    state.lastKsCycle = rows;
    series[0]?.setData(toKsCycleHistData(rows));
    return;
  }
  if (kind === "rsi") {
    const rsi = input.rsi!;
    if (state.lastRsi === rsi && !dataChanged) return;
    state.lastRsi = rsi;
    const displayRsi = currentDisplay();
    series[0]?.applyOptions({ color: displayColor(displayRsi.rsi.lineColor, "--color-primary"), lineWidth: displayRsi.rsi.lineWidth as 1 | 2 | 3 | 4 });
    series[1]?.applyOptions({ color: displayColor(displayRsi.rsi.signalColor, "--color-warning") });
    series[0]!.setData(rsi.map((p) => (p.value === null ? { time: p.date as Time } : { time: p.date as Time, value: p.value })));
    series[1]?.setData(rsi.map((p) => (p.signal === null ? { time: p.date as Time } : { time: p.date as Time, value: p.signal })));
    return;
  }
  // Панель rs: серия 0 — гистограмма Mansfield (цвет по знаку), 1 — классический RS, 2 — SMA 50.
  const classic = input.rsMode === "classic";
  const mansfield = input.mansfield ?? [];
  const display = currentDisplay();
  const { pos, neg } = mansfieldBarColors(display);
  series[0]?.applyOptions({ visible: !classic });
  const mansfieldBars: HistogramData<Time>[] = mansfield.flatMap((p) =>
    (p.mansfieldPct === null ? [] : [{ time: p.date as Time, value: p.mansfieldPct, color: p.mansfieldPct >= 0 ? pos : neg }]));
  series[0]?.setData(mansfieldBars);
  const rsPoints = classic ? input.rs ?? [] : [];
  series[1]?.applyOptions({ visible: classic, color: displayColor(display.rs.classicColor, "--color-fetch"), lineWidth: display.rs.lineWidth as 1 | 2 | 3 | 4 });
  series[1]?.setData(rsPoints.map((p) => ({ time: p.date as Time, value: p.value })));
  series[2]?.applyOptions({ visible: classic, color: displayColor(display.rs.smaColor, "--color-warning"), lineWidth: 1 });
  series[2]?.setData(classic ? toLine(smaOf(rsPoints, 50)) : []);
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

/** Создание/обновление оверлей-линий pane 0 по ключам (скрытие — без removeSeries). */
export function syncOverlays(
  chart: IChartApi,
  slots: Map<import("./chart-theme").OverlayKey, import("./chart-theme").OverlaySlot>,
  overlays: Array<{ key: import("./chart-theme").OverlayKey; points: IndicatorPoint[]; style?: import("./chart-theme").OverlayThemeStyle }>,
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
