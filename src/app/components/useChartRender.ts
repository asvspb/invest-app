/**
 * @fileoverview Один график lightweight-charts v5: pane 0 — свечи + оверлеи + RVOL-гистограмма,
 * нижние панели (Pro Clean OBV / RSI 14 / RS) делегированы chart-render-panes.ts.
 * Показ/скрытие панелей — только IPaneApi.setVisible; маркеры дивергенций — createSeriesMarkers.
 */

import { onUnmounted, ref, shallowRef, type Ref } from "vue";
import {
  CandlestickSeries, LineSeries, createChart, createSeriesMarkers,
  type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi, type ISeriesPrimitive,
  type MouseEventParams, type SeriesMarker, type Time,
} from "lightweight-charts";
import type { IndicatorPoint, RsPoint } from "@shared/indicators";
import type { RsiProPoint, VolumeProPoint } from "@shared/indicators-pro";
import type { BollingerPoint, DonchianPoint, SupertrendPoint } from "@shared/chart-trend-indicators";
import type { RvwapPoint } from "@shared/chart-rvwap";
import type { AutoFibResult } from "@shared/chart-auto-fib";
import { createStage2Overlays, type Stage2Handle } from "./chart-render-overlays";
import type { ObvICalcResult } from "@shared/obv-icalc";
import type { ChartSeriesKind, ChartUnit } from "@shared/candles-aggregate";
import type { MacroHistPoint } from "@shared/ks-expect-indicator";
import { isMacroPaneKind, MACRO_PANE_SPECS, type MacroPaneKind } from "@shared/macro-hist-specs";
import type { LiveQuote } from "@shared/quote-merge";
import { applyChartTheme, INITIAL_CHART_OPTIONS, mainPriceFormat, readToken, type CandleStyle, type ChartSeries, type LowerPaneKind, type OverlayKey, type OverlaySlot, type OverlayThemeStyle } from "./chart-theme";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import { applyLowerPaneData, restoreVisibleRange, seriesSignatureChanged, syncOverlays, type LowerPaneState } from "./chart-render-panes";
import { syncPaneLabels } from "./chart-pane-labels";
import { createLowerSeries, currentDisplay, dashToLwcStyle, displayColor, isHistogramSlot, lowerPaneLevels, lowerPaneStyle, LOWER_PANE_KINDS, rsPaneLevels, syncPriceLinesStyled, type LowerSlot } from "./chart-pane-styles";
import { createVolumeHandle, type VolumeHandle } from "./chart-volume-handle";
import { createFutureAxis, type FutureAxisController } from "./chart-axis-future";
import { createFitController } from "./chart-render-fit";
import { createChartViewSync } from "./chart-view-sync";
import { syncVpPrimitive } from "./chart-vp-attach";
import { crosshairStateOf, type CrosshairState } from "./chart-render-crosshair";
export type { CrosshairState } from "./chart-render-crosshair";
const MAIN_STRETCH = 4, LOWER_STRETCH = 1;
/** null points become whitespace (a gap), never a fake 0; a null pane is not shown. */
export interface OverlayInput {
  key: OverlayKey; points: IndicatorPoint[];
  style?: OverlayThemeStyle;
}
export interface ChartRenderInput {
  candles: Array<{ date: string; open: number; high: number; low: number; close: number }>;
  overlays: OverlayInput[];
  candleStyle?: CandleStyle;
  obvICalc: ObvICalcResult | null; // Pro Clean OBV: режим + MA/BB + дивергенции; null = нет объёма
  obvFlowPct: boolean; // «Поток %» вместо накопительного OBV
  rsi: RsiProPoint[] | null;
  rs: RsPoint[] | null;
  mansfield: Array<{ date: string; mansfieldPct: number | null }> | null; // (ratio/SMA50 − 1)×100
  rsMode: "mansfield" | "classic";
  volume: VolumeProPoint[] | null;
  supertrend: SupertrendPoint[] | null; // оверлеи Этапа 2 (null = выключен)
  donchian: DonchianPoint[] | null;
  bb: BollingerPoint[] | null;
  rvwap: RvwapPoint[] | null;
  /** Макро-гистограммы «к MA200» по видам панелей (пусто = выключены/нет данных). */
  macroPanes: Partial<Record<MacroPaneKind, MacroHistPoint[]>>;
  /** Имя бенчмарка для подписи панели RS (rsPeer от текущего тикера). */
  rsPeerLabel?: string;
  /** Инверсия zcycSlope (2Y−10Y): меняет подпись макро-панели на « (инв.)». */
  zcycSlopeInvert?: boolean;
  seriesKind: ChartSeriesKind;
  unit: ChartUnit;
  tf: ChartTimeframe;
  /** Тикер, к которому относятся candles (loadedTicker, не опережает загрузку). */
  ticker?: string;
  /** Счётчик изменений настроек отображения: инкремент заставляет apply*() обновить стили. */
  styleEpoch?: number;
  /** Примитив Volume Profile (attach/detach на основной серии). */
  vpPrimitive?: ISeriesPrimitive<Time> | null;
  /** Авто-«Фибоначчи»: сетка уровней ATH/ATL (null = выключен). */ autoFib?: AutoFibResult | null;
}
export interface ChartRenderApi { chart: IChartApi; series: ChartSeries; }
export function useChartRender(el: Ref<HTMLDivElement | null>) {
  const hoveredDate = ref<string | null>(null);
  const crosshair = ref<CrosshairState | null>(null);
  const api = shallowRef<ChartRenderApi | null>(null);
  let chart: IChartApi | null = null;
  let candleSeries: ISeriesApi<"Candlestick"> | null = null;
  let lineSeries: ISeriesApi<"Line"> | null = null;
  let mainKind: ChartSeriesKind = "ohlc";
  let lastCandleStyle: CandleStyle | undefined, lastCandles: ChartRenderInput["candles"] | null = null;
  let lastICalc: ObvICalcResult | null = null, lastRsi: RsiProPoint[] | null = null;
  let lastMacro: Partial<Record<MacroPaneKind, MacroHistPoint[]>> = {};
  const overlaySlots = new Map<OverlayKey, OverlaySlot>();
  const lower: LowerSlot[] = [];
  const divMarkers = new Map<LowerPaneKind, ISeriesMarkersPluginApi<Time>>();
  let volume: VolumeHandle | null = null;
  let stage2: Stage2Handle | null = null;
  let tradeMarkers: ISeriesMarkersPluginApi<Time> | null = null;
  let futureAxis: FutureAxisController | null = null;
  let lastStyleEpoch: number | undefined = undefined;
  let lastTf: ChartTimeframe = "D";
  let attachedVp: ISeriesPrimitive<Time> | null = null;
  const viewSync = createChartViewSync();
  const fitter = createFitController(() => chart, () => lastCandles, (fn) => viewSync.runMuted(fn));
  function mainSeries(): ChartSeries | null { return mainKind === "line" ? lineSeries : candleSeries; }
  function onCrosshairMove(param: MouseEventParams<Time>): void {
    const series = mainSeries();
    const hit = chart && series ? crosshairStateOf(param, chart, series, mainKind) : null;
    hoveredDate.value = hit?.date ?? null;
    crosshair.value = hit?.state ?? null;
  }
  /** Нижние панели включаются/выключаются на месте; сами панели создаются один раз. */
  function ensureLower(kinds: LowerPaneKind[]): void {
    if (!chart) return;
    for (const kind of LOWER_PANE_KINDS) {
      let slot = lower.find((item) => item.kind === kind);
      if (!slot) {
        const paneIndex = chart.panes().length;
        // Серии всегда видимы: включение/выключение — ТОЛЬКО на панели (регресс 40d661b/201abbf).
        const series = createLowerSeries(chart, kind, paneIndex);
        if (kind === "obv-icalc") divMarkers.set(kind, createSeriesMarkers<Time>(series[0]!, []));
        chart.panes()[paneIndex]?.setStretchFactor(LOWER_STRETCH);
        chart.panes()[paneIndex]?.setVisible(false);
        slot = { kind, series, paneIndex, loaded: false, priceLines: [] };
        lower.push(slot);
      }
      const pane = chart.panes()[slot.paneIndex];
      const isOn = kinds.includes(kind);
      if (pane && pane.visible() !== isOn) pane.setVisible(isOn);
    }
  }
  function ensureMainSeries(kind: ChartSeriesKind): void {
    if (!chart || (kind === mainKind && mainSeries())) return;
    if (candleSeries) { chart.removeSeries(candleSeries); candleSeries = null; attachedVp = null; }
    if (lineSeries) { chart.removeSeries(lineSeries); lineSeries = null; attachedVp = null; }
    mainKind = kind;
    // У линии нативная горизонталь выключена — её рисует оверлей на уровне значения ряда.
    chart.applyOptions({ crosshair: { horzLine: { visible: kind !== "line" } } });
    crosshair.value = null;
    if (kind === "line") lineSeries = chart.addSeries(LineSeries, { lineWidth: 2 }, 0);
    else candleSeries = chart.addSeries(CandlestickSeries, { borderVisible: false }, 0);
    const series = mainSeries();
    if (series) api.value = { chart, series };
  }
  function render(input: ChartRenderInput): void {
    if (!chart) return;
    const prevKind = mainKind;
    ensureMainSeries(input.seriesKind);
    const kindChanged = mainKind !== prevKind;
    const series = mainSeries();
    if (!series) return;
    attachedVp = syncVpPrimitive(series, attachedVp, input.vpPrimitive ?? null);
    const timeScale = chart.timeScale();
    const prevRange = timeScale.getVisibleLogicalRange();
    const dataChanged = input.candles !== lastCandles;
    const seriesChanged = seriesSignatureChanged(lastCandles, input.candles);
    // Смена настроек отображения обновляет стили без setData (цвета/толщины/зоны).
    const displayChanged = input.styleEpoch !== undefined && input.styleEpoch !== lastStyleEpoch;
    lastStyleEpoch = input.styleEpoch ?? lastStyleEpoch;
    lastCandles = input.candles;
    lastTf = input.tf;
    lastCandleStyle = input.candleStyle;
    const kinds: LowerPaneKind[] = [];
    if (input.obvICalc !== null) kinds.push("obv-icalc");
    if (input.rsi !== null) kinds.push("rsi");
    // Панель rs работает в двух режимах: классическая пара или Mansfield (IMOEX).
    if (input.rs !== null || input.mansfield !== null) kinds.push("rs");
    for (const spec of MACRO_PANE_SPECS) {
      const rows = input.macroPanes[spec.paneKind];
      if (rows && rows.some((p) => p.hist !== null)) kinds.push(spec.paneKind);
    }
    viewSync.runMuted(() => {
      if (dataChanged || kindChanged) {
        if (mainKind === "line") {
          (series as ISeriesApi<"Line">).setData(input.candles.map((c) => ({ time: c.date as Time, value: c.close })));
        } else {
          (series as ISeriesApi<"Candlestick">).setData(input.candles.map((c) =>
            ({ time: c.date as Time, open: c.open, high: c.high, low: c.low, close: c.close })));
        }
        // Даты предыдущего тикера не должны оставаться в скрытых сериях и оверлеях.
        for (const slot of lower) {
          slot.loaded = false;
          slot.series.forEach((s, j) => { if (j > 0 || !kinds.includes(slot.kind)) s.setData([]); });
        }
        // Ось времени продолжается будущими месяцами/годами (whitespace-серия).
        futureAxis?.sync(input.candles.map((c) => c.date), input.tf);
      }
      ensureLower(kinds);
      series.applyOptions({ priceFormat: mainPriceFormat(input.unit) });
      syncOverlays(chart!, overlaySlots, input.overlays, dataChanged);
      const lowerData = { obv: null, obvICalc: input.obvICalc, obvFlowPct: input.obvFlowPct, rsi: input.rsi, rs: input.rs, mansfield: input.mansfield, rsMode: input.rsMode, macroPanes: input.macroPanes };
      const paneState: LowerPaneState = { lastICalc, lastRsi, lastMacro };
      for (const slot of lower) {
        if (!kinds.includes(slot.kind)) continue;
        // obv-icalc/rsi пересчитываются по ссылке результата (флаги меняют объект без смены свечей).
        if (slot.kind === "rs" && slot.loaded && !dataChanged && !displayChanged) continue;
        applyLowerPaneData(slot.kind, slot.series as ISeriesApi<"Line">[], lowerData, dataChanged || displayChanged, paneState, divMarkers.get(slot.kind));
        const levels = slot.kind === "rs" ? rsPaneLevels(input.rsMode) : lowerPaneLevels(slot.kind, input.obvFlowPct);
        const lineOwner = (slot.kind === "rs" ? slot.series[1] : slot.series[0]) as ISeriesApi<"Line"> | undefined;
        if (lineOwner) {
          const display = currentDisplay();
          const showZones = slot.kind === "rsi" ? display.rsi.showZones : slot.kind === "obv-icalc" ? display.obv.showZones : slot.kind === "rs" ? display.rs.showZeroLine : true;
          const zoneColor = slot.kind === "rsi" ? displayColor(display.rsi.lineColor, "--color-text-muted") : isMacroPaneKind(slot.kind) ? readToken("--color-text-muted") : lowerPaneStyle(slot.kind, 2).color;
          const zoneDash = slot.kind === "rsi" ? dashToLwcStyle(display.rsi.zoneLineStyle) : isMacroPaneKind(slot.kind) ? 2 : undefined;
          slot.priceLines = syncPriceLinesStyled(lineOwner, slot.priceLines, levels, zoneColor, showZones, zoneDash);
        }
        slot.loaded = true;
      }
      lastICalc = paneState.lastICalc;
      lastRsi = paneState.lastRsi;
      lastMacro = paneState.lastMacro;
      // Подписи нижних панелей: только включённые kinds, топ по getHeight() панелей.
      syncPaneLabels(el.value, chart,
        lower.filter((s) => kinds.includes(s.kind)).map((s) => ({ paneIndex: s.paneIndex, kind: s.kind })),
        input.rsPeerLabel ?? "", input.zcycSlopeInvert ?? false);
      volume?.apply(input.volume, dataChanged || displayChanged);
      stage2?.apply({ supertrend: input.supertrend, donchian: input.donchian, bb: input.bb, rvwap: input.rvwap, autoFib: input.autoFib ?? null }, dataChanged || displayChanged, series);
      if (input.candles.length > 0 && dataChanged && (!prevRange || seriesChanged)) {
        viewSync.restoreOrFit(chart!, input.ticker, input.tf, input.candles, () => fitter.fitWithMargin());
      } else if (input.candles.length > 0 && !seriesChanged && !kindChanged && prevRange) {
        // TD-56: setData/setData([])/ensureLower при toggle индикаторов не должны сдвигать окно.
        restoreVisibleRange(timeScale, prevRange);
      }
    });
    viewSync.setContext(input.ticker ?? "", input.tf, input.candles);
  }
  /** Точечное обновление последнего бара живой котировкой — без setData и сброса масштаба. */
  function updateLastBar(bar: LiveQuote, volumePoint?: VolumeProPoint | null): void {
    const series = mainSeries();
    if (!series) return;
    viewSync.runMuted(() => {
      const scale = chart?.timeScale();
      const prevRange = scale?.getVisibleLogicalRange() ?? null;
      // Первый живой бар нового торгового дня: whitespace правее него снимается до update.
      const axisGrew = futureAxis?.trimPast(bar.date) === true;
      const point = { time: bar.date as Time, open: bar.open, high: bar.high, low: bar.low, close: bar.close };
      if (mainKind === "line") (series as ISeriesApi<"Line">).update({ time: point.time, value: bar.close });
      else (series as ISeriesApi<"Candlestick">).update(point);
      if (axisGrew && scale && prevRange) restoreVisibleRange(scale, prevRange);
    });
    volume?.updateLast(volumePoint ?? null, lastTf);
  }
  function mount(): void {
    const container = el.value;
    if (!container || chart) return;
    chart = createChart(container, INITIAL_CHART_OPTIONS);
    candleSeries = chart.addSeries(CandlestickSeries, { borderVisible: false });
    tradeMarkers = createSeriesMarkers<Time>(candleSeries, []);
    chart.subscribeCrosshairMove(onCrosshairMove);
    chart.panes()[0]?.setStretchFactor(MAIN_STRETCH);
    volume = createVolumeHandle(chart);
    stage2 = createStage2Overlays(chart);
    futureAxis = createFutureAxis(chart);
    viewSync.attach(chart, container);
    api.value = { chart, series: candleSeries };
  }
  /** Маркеры сделок Тестера (входы/выходы); маркеры OBV-iCalc живут на своей панели. */
  function setTradeMarkers(markers: SeriesMarker<Time>[]): void { tradeMarkers?.setMarkers(markers); }
  /** Центрирование на дате сделки (±30 баров). Индекс — у шкалы времени, не у главной серии. */
  function scrollToDate(isoDate: string, dates: string[]): void {
    if (!chart) return;
    const scale = chart.timeScale();
    const idx = scale.timeToIndex(isoDate as Time, true);
    const fallback = idx ?? dates.length - 1;
    if (fallback < 0) return;
    viewSync.runMuted(() => scale.setVisibleLogicalRange({ from: Math.max(0, fallback - 30), to: fallback + 30 }));
  }
  function fit(): void { viewSync.restoreOrFitCurrent(() => fitter.fitWithMargin()); }
  function resetPriceScale(): void { mainSeries()?.priceScale().applyOptions({ autoScale: true }); }
  function resetView(): void { viewSync.clearCurrent(); resetPriceScale(); viewSync.runMuted(() => fitter.fitWithMargin()); }
  /** Re-reads the CSS tokens: call on mount and on `theme:changed`. */
  function applyTheme(): void {
    if (!chart) return;
    applyChartTheme(chart, candleSeries, lineSeries, overlaySlots.values(), lastCandleStyle, mainKind !== "line");
    // Гистограммам (rs/ks-expect index 0) LineSeries-опции не слать — цвет красится данными.
    for (const slot of lower) slot.series.forEach((s, j) => { if (!isHistogramSlot(slot.kind, j)) s.applyOptions(lowerPaneStyle(slot.kind, j)); });
    volume?.applyTheme();
  }
  function dispose(): void {
    api.value = null;
    viewSync.dispose(chart);
    if (chart) { chart.unsubscribeCrosshairMove(onCrosshairMove); chart.remove(); }
    chart = null;
    candleSeries = null;
    lineSeries = null;
    futureAxis?.dispose();
    futureAxis = null;
    overlaySlots.clear();
    lower.length = 0;
    divMarkers.clear();
    syncPaneLabels(el.value, null, [], "", false);
    volume?.dispose();
    volume = null;
    tradeMarkers = null;
    stage2 = null;
    attachedVp = null;
    fitter.cancel();
    lastCandles = null;
    lastICalc = null;
    lastRsi = null;
    lastMacro = {};
  }
  onUnmounted(dispose);
  return { hoveredDate, crosshair, api, mount, render, applyTheme, fit, resetPriceScale, resetView, updateLastBar, setTradeMarkers, scrollToDate };
}
