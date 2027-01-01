<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { DRAWING_TOOL_POINTS } from "@shared/chart-geometry";
import type { RsPoint } from "@shared/indicators";
import type { KsCyclePoint } from "@shared/ks-cycle-types";
import ChartFloatingLegend, { type LegendIndicator } from "./ChartFloatingLegend.vue";
import ChartToolbar from "./ChartToolbar.vue";
import ChartIndicatorsPopover from "./ChartIndicatorsPopover.vue";
import ChartSignalPanel from "./ChartSignalPanel.vue";
import ChartSettingsModal from "./ChartSettingsModal.vue";
const settingsOpen = ref(false), settingsSection = ref<string | null>(null);
function openSettings(section: string | null = null): void { settingsSection.value = section; settingsOpen.value = true; }
import ChartCrosshairOverlay from "./ChartCrosshairOverlay.vue";
import type { CandleStyle } from "./chart-theme";
import ChartToolRail from "./ChartToolRail.vue";
import ChartDrawingStyleBar from "./ChartDrawingStyleBar.vue";
import { hasRsPane, rsPeer } from "./chart-tickers";
import { useChartQuotes, type ChartLiveQuote } from "./useChartQuotes";
import { lowerColor } from "./chart-theme";
import { useChartData } from "./useChartData";
import { useChartDrawings } from "./useChartDrawings";
import { useChartRender } from "./useChartRender";
import { useChartVerticalPan } from "./useChartVerticalPan";
import { useChartIndicators } from "./useChartIndicators";
import { useChartBacktest, tradesToMarkers } from "./useChartBacktest";
import ChartBacktestDrawer from "./ChartBacktestDrawer.vue";
import { buildActiveOverlays, buildLegendIndicators, buildToasts, legendCandleOf, resolveMaStyles, type MaKey, type MaStyle, type Toast } from "./chart-view-model";
import { useChartSettings } from "./useChartSettings";
import { resolveChartCandleColors } from "./chart-theme";
import { getRvwapWindowForTf } from "@shared/chart-rvwap";
import { MACRO_PANE_SPECS } from "@shared/macro-hist-specs";
import { isSyntheticTicker } from "@shared/synthetic-series";
import { CHART_VP_UI_TEXT, DEFAULT_CHART_VP, type ChartVolumeProfileSettings } from "@shared/chart-settings-vp";
import { useChartVolumeProfile } from "./useChartVolumeProfile";
import { useChartSyntheticLevels } from "./useChartSyntheticLevels";
import { useChartVpPicker } from "./useChartVpPicker"; import { VP_EVENTS } from "./chart-vp-events";
const { ticker, loadedTicker, tf, setTf, provider, candles, loading, error, rsError, source, cached, stale, revalidating, lagDays, seriesKind, unit, splitAdjustments, synthetic, refresh, rsPoints, benchCandles, ensureBenchmark } = useChartData();
const isSynthetic = computed(() => isSyntheticTicker(ticker.value));
const isMoexShareNow = computed(() => /\.TQBR$/.test(ticker.value));
const signalsOpen = ref(false);
const { flags, patch, ema20, sma50, sma200, obvICalc, rsi, atr, volume, rvwap, supertrend, donchian, bb, mansfield, signalReport, signalVerdict, macro, ksCycle, onVolumeLiveTick, autoFib, onAutoFibLiveTick } =
  useChartIndicators(candles, rsPoints, computed(() => hasRsPane(ticker.value)), benchCandles, signalsOpen, tf);
const { macroByFlag, macroPanes, macroUnavailable, refreshMacroPanes } = macro;
const { ksCycleAligned, ksCycleUnavailable, ksCycleLivePoint, refreshKsCycle, onRgbiLiveTick } = ksCycle;
const activeMacroFlags = computed(() => MACRO_PANE_SPECS.filter((spec) => flags.value[spec.flag]).map((spec) => spec.flag));
const { config: btConfig, patch: patchBt, resetConfig: resetBt, isOpen: btOpen, open: openBt, close: closeBt,
  showMarkers: btShowMarkers, result: btResult } = useChartBacktest(candles, tf, computed(() => ({
    supertrend: supertrend.value, donchian: donchian.value, ema20: ema20.value, sma200: sma200.value,
    rsi: rsi.value, atr: atr.value, volume: volume.value, obv: obvICalc.value,
    // Страховка: кешированный IMOEX не подмешиваем к не-MOEX тикерам (dx.f, xauusd).
    mansfieldByDate: isMoexShareNow.value ? new Map(mansfield.value.map((p) => [p.date, p.mansfieldPct ?? 0])) : undefined,
  })), ticker);
// useRsFilter активен + открыт Тестер на акции MOEX → ленивая подгрузка IMOEX.
watch(() => [btConfig.value.useRsFilter, btOpen.value, isMoexShareNow.value] as const,
  ([useRs, open, moex]) => { if (useRs && open && moex) void ensureBenchmark(); }, { immediate: true });
// Маркеры сделок: пересчитываются при изменении результата/тумблера.
const tradeDates = computed(() => candles.value.map((c) => c.date));
watch([btResult, btShowMarkers], ([result, show]) => { setTradeMarkers(show ? tradesToMarkers(result) : []); });
const isFullscreen = ref(false), customError = ref("");
const chartEl = ref<HTMLDivElement | null>(null);
const { hoveredDate, crosshair, api, mount, render, applyTheme, fit, resetPriceScale, resetView, updateLastBar, setTradeMarkers, scrollToDate } = useChartRender(chartEl);
const barDates = computed(() => candles.value.map((c) => c.date)); const drawings = useChartDrawings({ api, el: chartEl, ticker, barDates, tf });
const { tool, selectedId, selectedColor, selectedOpacity, selectedTool, draft } = drawings;
useChartVerticalPan({ api, el: chartEl, tool });
// TD-центр настроек: свечи/MA живут в settings (В1), рендер — resolveChartCandleColors.
const { settings: chartSettings, updateSection } = useChartSettings();
const vpSettings = computed<ChartVolumeProfileSettings>(() => chartSettings.value.volumeProfile ?? DEFAULT_CHART_VP);
const commitVpRange = (fixedRange: { fromDate: string; toDate: string }): void =>
  updateSection("volumeProfile", { fixedRange, mode: "frvp", enabled: true });
const { picking: vpPicking, pendingDates: vpPendingDates } = useChartVpPicker({ api, el: chartEl, candles, commit: commitVpRange });
const { primitive: vpPrimitive, legend: vpLegend, onLiveTick: onVpLiveTick, refreshTheme: refreshVpTheme } =
  useChartVolumeProfile({ api, candles, tf, ticker: loadedTicker, settings: vpSettings, pickerDates: vpPendingDates, onFixedRange: commitVpRange });
const vpNote = computed(() => (vpPicking.value ? CHART_VP_UI_TEXT.FIXED_PICK_ACTIVE : vpLegend.value.text));
const styleEpoch = ref(0);
watch(() => chartSettings.value.display, () => { styleEpoch.value += 1; }, { deep: true });
const candleStyle = computed<CandleStyle>(() => resolveChartCandleColors(chartSettings.value));
function updateCandleStyle(next: CandleStyle): void {
  updateSection("candles", {
    upColor: next.upColor ?? null, downColor: next.downColor ?? null,
    wickUpColor: next.wickUpColor ?? null, wickDownColor: next.wickDownColor ?? null,
    borderVisible: next.borderVisible ?? true, wickVisible: next.wickVisible ?? true });
}
function resetCandleStyle(): void { updateSection("candles", { upColor: null, downColor: null, wickUpColor: null, wickDownColor: null, palette: "auto" }); }
const maStyles = computed<Record<MaKey, MaStyle>>(() => resolveMaStyles(chartSettings.value.ma));
function updateMaStyle(key: MaKey, patchStyle: Partial<MaStyle>): void {
  const current = maStyles.value[key];
  updateSection("ma", { [key]: { color: patchStyle.color ?? current.color, lineWidth: patchStyle.lineWidth ?? current.lineWidth } });
}
const overlays = computed(() => buildActiveOverlays(
  { ema20: flags.value.ema20, sma50: flags.value.sma50, sma200: flags.value.sma200 },
  { ema20: ema20.value, sma50: sma50.value, sma200: sma200.value }, maStyles.value));
watch(isSynthetic, (syn) => { if (syn && btOpen.value) closeBt(); });
const lastBarDate = computed(() => candles.value.at(-1)?.date ?? "");
const isMoexShare = computed(() => !isSynthetic.value && (isMoexShareNow.value || !hasRsPane(ticker.value)));
const obvShown = computed(() => flags.value.obv && obvICalc.value !== null);
const rsShown = computed(() => flags.value.rs && (flags.value.rsMode === "mansfield" ? mansfield.value.length > 0 : hasRsPane(ticker.value) && rsPoints.value.length > 0));
// Ленивая подгрузка IMOEX: только Mansfield-режим на акциях MOEX (RS или Сигналы открыты).
watch(() => [flags.value.rs, flags.value.rsMode, signalsOpen.value, isMoexShare.value] as const,
  ([rs, mode, open, moex]) => { if (rs && mode === "mansfield" && moex) void ensureBenchmark(); }, { immediate: true });
const chartInput = computed(() => ({
  ticker: loadedTicker.value,
  candles: candles.value,
  overlays: overlays.value.map(({ key, points, style }) => ({ key, points, style })),
  candleStyle: candleStyle.value,
  obvICalc: obvShown.value ? obvICalc.value : null, obvFlowPct: flags.value.obvFlowPct,
  rsi: flags.value.rsi ? rsi.value : null,
  rs: flags.value.rs && flags.value.rsMode === "classic" && hasRsPane(ticker.value) ? rsPoints.value : null,
  mansfield: rsShown.value && flags.value.rsMode === "mansfield" ? mansfield.value : null, rsMode: flags.value.rsMode,
  volume: flags.value.volume ? volume.value : null,
  supertrend: flags.value.supertrend ? supertrend.value : null, donchian: flags.value.donchian ? donchian.value : null,
  bb: flags.value.bb ? bb.value : null,
  rvwap: rvwap.value,
  autoFib: autoFib.value,
  macroPanes: macroPanes.value,
  ksCycle: ksCycleAligned.value,
  rsPeerLabel: rsPeer(ticker.value),
  zcycSlopeInvert: flags.value.zcycSlopeInvert,
  seriesKind: seriesKind.value,
  unit: unit.value,
  tf: tf.value,
  // themeTick: при смене темы HistogramSeries (rs/ks-expect) перекрашиваются в новые токены.
  styleEpoch: styleEpoch.value + themeTick.value,
  vpPrimitive,
}));
const dateIndex = computed(() => new Map(candles.value.map((c, i) => [c.date, i]))); const rsByDate = computed(() => new Map(rsPoints.value.map((p: RsPoint) => [p.date, p.value])));
const activeIndex = computed((): number | null => {
  const last = candles.value.length - 1;
  if (last < 0) return null;
  return (hoveredDate.value && dateIndex.value.get(hoveredDate.value)) || last;
});
/** Инкремент на `theme:changed` + референсные уровни SYN:* (0, P10/P50/P90). */
const themeTick = ref(0); useChartSyntheticLevels(api, synthetic, themeTick);
/** Кнопка «Обновить»: основной ряд синхронно + включённые макро-панели force-запросом. */
function onRefresh(): void {
  refresh(true);
  void refreshMacroPanes();
  void refreshKsCycle();
}
/** Точка «Цикла КС» под кроссхейром (O(1) по индексу), fallback — последняя непустая. */
const ksCyclePoint = computed((): KsCyclePoint | null => {
  const rows = ksCycleAligned.value;
  if (!rows) return null;
  const at = activeIndex.value;
  return (at !== null ? rows[at] : undefined) ?? rows.filter((p) => p !== null).at(-1) ?? null;
});
const legendIndicators = computed((): LegendIndicator[] => {
  void themeTick.value;
  const index = activeIndex.value;
  const st = supertrend.value.at(-1);
  return buildLegendIndicators({
    index,
    overlays: overlays.value.map(({ label, points, style }) => ({ label, points, color: style.color })),
    volume: volume.value, showVolume: flags.value.volume,
    rvwap: rvwap.value, showRvwap: flags.value.rvwap, rvwapWindow: getRvwapWindowForTf(flags.value.rvwapWindow, tf.value),
    obvICalc: obvICalc.value, showObv: obvShown.value,
    rsi: rsi.value, showRsi: flags.value.rsi, rsiPoint: rsi.value[index],
    atr: atr.value, showAtr: flags.value.atr, atrPoint: atr.value[index],
    rsPoints: rsPoints.value, showRs: rsShown.value, rsByDate: rsByDate.value,
    date: index === null ? "" : candles.value[index]?.date ?? "",
    stPoint: st && st.value !== null ? { value: st.value, dir: st.dir } : null, showSt: flags.value.supertrend,
    dcPosPct: donchian.value.at(-1)?.posPct ?? null, showDc: flags.value.donchian,
    bbPoint: bb.value[index] ?? null, showBb: flags.value.bb,
    mrsPct: mansfield.value[index]?.mansfieldPct ?? null, showMrs: rsShown.value && flags.value.rsMode === "mansfield",
    macroPoints: macroByFlag.value, activeMacroFlags: activeMacroFlags.value,
    zcycSlopeInvert: flags.value.zcycSlopeInvert,
    unit: unit.value,
    pricePrecision: synthetic.value?.precision ?? (unit.value === "г" ? 3 : 2),
  });
});
const legendCandle = computed(() => legendCandleOf(candles.value, activeIndex.value));
function showAxis(toggleId: string): void { patch({ [toggleId]: !flags.value[toggleId as keyof typeof flags.value] }); } // toggle = имя флага
const toasts = computed((): Toast[] => buildToasts({
  tool: tool.value, arity: tool.value ? DRAWING_TOOL_POINTS[tool.value] : undefined,
  draftCount: draft.value.length, selected: selectedId.value !== null,
  obvUnavailable: flags.value.obv && obvICalc.value === null, macroUnavailable: macroUnavailable.value,
  ksCycleUnavailable: ksCycleUnavailable.value,
  customError: customError.value, error: error.value, rsError: rsError.value, drawingError: drawings.error.value,
}));
/** Mount + `theme:changed`: chart and drawing colours come from tokens. */
function applyAllTheme(): void { applyTheme(); drawings.applyDrawingTheme(); refreshVpTheme(); themeTick.value++; }
const tabActive = ref(false); // активная вкладка «График» = авто-пуллинг котировок
function onTabChanged(event: Event): void {
  const active = (event as CustomEvent<{ tab: string }>).detail?.tab === "chart";
  tabActive.value = active;
  if (active) afterLayout();
}
function afterLayout(): void { requestAnimationFrame(() => { fit(); drawings.requestRedraw(); }); }
/** Приоритет Escape: поповер (сам) → шторка Тестера → Сигналы → fullscreen. */
function closeSettingsForPick(): void { settingsOpen.value = false; }
function onFullscreenEscape(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  if (btOpen.value) { closeBt(); return; }
  if (settingsOpen.value) { settingsOpen.value = false; return; }
  if (signalsOpen.value) { signalsOpen.value = false; return; } else if (isFullscreen.value && !document.querySelector(".tv-popover")) isFullscreen.value = false;
}
/** Настройка свечей не относится к линейным рядам (доходности, курсы). */
function onCanvasDoubleClick(event: MouseEvent): void {
  const paneH = api.value?.chart.panes()[0]?.getHeight() ?? 0;
  const top = chartEl.value?.getBoundingClientRect().top ?? 0;
  if (seriesKind.value === "ohlc" && paneH > 0 && event.clientY - top <= paneH) openSettings("candles");
}
const { nextPollAt, lane: quoteLane, barUpdatedAt } = useChartQuotes({
  ticker,
  peer: computed(() => (hasRsPane(ticker.value) ? rsPeer(ticker.value) : "")),
  provider,
  active: tabActive,
  candles,
  tf,
  // Живой бар: ряд слит в useChartQuotes — точечно обновляем серию.
  onQuote: (name: string, quote: ChartLiveQuote) => {
    if (name === ticker.value) {
      onVolumeLiveTick(quote);
      onAutoFibLiveTick(quote);
      let ksLast: KsCyclePoint | null = null;
      if (ticker.value === "RGBI") { onRgbiLiveTick(quote); ksLast = ksCycleLivePoint.value; }
      updateLastBar(quote, volume.value.at(-1) ?? null, ksLast);
      onVpLiveTick(name, quote);
    }
  },
});
onMounted(() => {
  tabActive.value = document.querySelector(".tab-panel.active")?.dataset.tab === "chart";
  mount();
  applyAllTheme();
  render(chartInput.value);
  document.addEventListener("theme:changed", applyAllTheme);
  document.addEventListener("tab:changed", onTabChanged);
  window.addEventListener("keydown", onFullscreenEscape);
  window.addEventListener(VP_EVENTS.PICK, closeSettingsForPick);
});
onUnmounted(() => {
  document.removeEventListener("theme:changed", applyAllTheme);
  document.removeEventListener("tab:changed", onTabChanged);
  window.removeEventListener("keydown", onFullscreenEscape); window.removeEventListener(VP_EVENTS.PICK, closeSettingsForPick);
});
watch(isFullscreen, afterLayout);
watch([ticker, tf], resetPriceScale);
// Тема — после render: панели OBV/RSI создаются внутри и нужно красить новые серии.
watch(chartInput, (input) => { render(input); applyTheme(); });
</script>
<template>
  <div class="tv-shell" :class="{ 'tv-fullscreen': isFullscreen }">
    <ChartToolbar v-model:ticker="ticker" :tf="tf" @update:tf="setTf" v-model:provider="provider"
      v-model:series-kind="seriesKind"
      v-model:signals-open="signalsOpen" v-model:backtest-open="btOpen" :show-trade-markers="btShowMarkers"
      :flags="flags" :verdict="signalVerdict"
      :ma-styles="maStyles" @update:ma-style="updateMaStyle" @patch="patch"
      v-model:custom-error="customError" :loading="loading" :source="source"
      :cached="cached" :stale="stale" :revalidating="revalidating" :lag-days="lagDays" :last-trade-date="lastBarDate" :next-poll-at="nextPollAt" :quote-lane="quoteLane" :bar-updated-at="barUpdatedAt"
      @refresh="onRefresh()" />
    <div class="tv-body">
      <div class="tv-stage">
        <ChartFloatingLegend :ticker="ticker" :loading="loading" :candle="legendCandle"
          :indicators="legendIndicators" :series-kind="seriesKind" :unit="unit" :ks-cycle-point="flags.ksCycle ? ksCyclePoint : null"
          :stale="stale" :revalidating="revalidating" :last-trade-date="lastBarDate"
          :split-adjustments="splitAdjustments" :synthetic="synthetic"
          :vp-note="vpNote"
          @open-settings="openSettings(null)" />
        <div ref="chartEl" class="tv-canvas" :class="{ 'vp-picking': vpPicking }" @dblclick="onCanvasDoubleClick"></div>
        <div v-if="!loading && candles.length === 0" class="tv-empty-state">
          <p>{{ error || `Нет торговых данных для ${ticker} за выбранный период` }}</p>
          <button class="btn btn-secondary btn-sm" type="button" @click="refresh(true)">Обновить</button>
        </div>
        <ChartSignalPanel v-if="signalsOpen && signalReport" :report="signalReport" :flags="flags"
          @toggle="showAxis" @close="signalsOpen = false" />
        <ChartBacktestDrawer v-if="btOpen" :result="btResult" :config="btConfig" :ticker="ticker" :tf="tf"
          :show-markers="btShowMarkers" @close="closeBt" @patch="patchBt" @reset="resetBt"
          @update:show-markers="btShowMarkers = $event" @focus-date="(d) => scrollToDate(d, tradeDates)" />
        <ChartCrosshairOverlay :crosshair="crosshair" :unit="unit" />
        <ChartSettingsModal :open="settingsOpen" :section="settingsSection" @close="settingsOpen = false" />
        <ChartDrawingStyleBar v-if="selectedId !== null && selectedTool !== 'fib'" :color="selectedColor" :opacity="selectedOpacity"
          :show-opacity="selectedTool === 'channel'"
          :auto-label="selectedTool === 'channel' ? 'Авто (тренд)' : 'Авто'"
          :manual-hint="selectedTool === 'channel' && selectedColor ? 'Ручной цвет · авто-тренд выкл.' : null"
          @preview="drawings.previewSelectedColor"
          @select="drawings.setSelectedColor" @preview-opacity="drawings.previewSelectedOpacity"
          @select-opacity="drawings.setSelectedOpacity" />
        <div class="tv-toast-layer" data-testid="chart-drawing-hint">
          <div v-for="item in toasts" :key="item.id" class="tv-toast"
            :class="{ 'tv-toast-error': item.error }" :role="item.error ? 'alert' : undefined">
            {{ item.text }}</div>
        </div>
      </div>
      <ChartToolRail v-model:tool="tool" :has-selection="selectedId !== null" :is-fullscreen="isFullscreen"
        @delete-selected="drawings.removeSelected()" @reset-scale="resetView" @update:is-fullscreen="isFullscreen = $event" />
    </div>
  </div>
</template>
