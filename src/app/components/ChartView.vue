<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { DRAWING_TOOL_POINTS } from "@shared/chart-geometry";
import type { IndicatorPoint, RsPoint } from "@shared/indicators";
import ChartFloatingLegend, { type LegendIndicator } from "./ChartFloatingLegend.vue";
import ChartToolbar, { type MaKey, type MaStyle } from "./ChartToolbar.vue";
import ChartIndicatorsPopover from "./ChartIndicatorsPopover.vue";
import ChartSignalPanel from "./ChartSignalPanel.vue";
import ChartCrosshairOverlay from "./ChartCrosshairOverlay.vue";
import type { CandleStyle } from "./chart-theme";
import ChartToolRail from "./ChartToolRail.vue";
import ChartDrawingStyleBar from "./ChartDrawingStyleBar.vue";
import { hasRsPane, rsPeer } from "./chart-tickers";
import { useChartQuotes } from "./useChartQuotes";
import type { LiveQuote } from "@shared/quote-merge";
import { lowerColor } from "./chart-theme";
import { useChartData } from "./useChartData";
import { useChartDrawings } from "./useChartDrawings";
import { useChartRender } from "./useChartRender";
import { useChartVerticalPan } from "./useChartVerticalPan";
import { useChartIndicators } from "./useChartIndicators";
import { buildLegendIndicators, buildToasts, legendCandleOf, rsWindowsText as rsWindowsTextOf, type Toast } from "./chart-view-model";
import { loadCandleStyle, loadMaStyles, saveCandleStyle, saveMaStyles } from "./chart-styles-storage";

const DRAW_TOOL_LABELS = { trendline: "линия", channel: "канал", fib: "фибо" };
const { ticker, tf, provider, candles, loading, error, rsError, source, cached, stale, lagDays, seriesKind, unit, refresh, rsPoints } = useChartData();
const { flags, patch, ema20, sma50, sma200, obvICalc, rsi, atr, volume, signalReport } =
  useChartIndicators(candles, rsPoints, computed(() => hasRsPane(ticker.value)));

const isFullscreen = ref(false), customError = ref("");
const signalsOpen = ref(false);

const chartEl = ref<HTMLDivElement | null>(null);
const { hoveredDate, crosshair, api, mount, render, applyTheme, fit, resetPriceScale, resetView, updateLastBar } = useChartRender(chartEl);
const barDates = computed(() => candles.value.map((c) => c.date));
const drawings = useChartDrawings({ api, el: chartEl, ticker, barDates });
const { tool, selectedId, selectedColor, selectedOpacity, selectedTool, draft } = drawings;
useChartVerticalPan({ api, el: chartEl, tool });

const candleModalOpen = ref(false), candleStyle = ref<CandleStyle>(loadCandleStyle());
function updateCandleStyle(next: CandleStyle): void { candleStyle.value = next; saveCandleStyle(next); }
function resetCandleStyle(): void { candleStyle.value = {}; saveCandleStyle({}); }

const maStyles = ref<Record<MaKey, MaStyle>>(loadMaStyles());
function updateMaStyle(key: MaKey, patchStyle: Partial<MaStyle>): void {
  maStyles.value = { ...maStyles.value, [key]: { ...maStyles.value[key], ...patchStyle } };
  saveMaStyles(maStyles.value);
}

type Overlay = { key: OverlayKey; label: string; points: IndicatorPoint[]; style: MaStyle };
const overlays = computed((): Overlay[] => {
  const defs: Array<[boolean, OverlayKey, string, IndicatorPoint[]]> = [
    [flags.value.ema20, "ema20", "EMA 20", ema20.value],
    [flags.value.sma50, "sma50", "SMA 50", sma50.value],
    [flags.value.sma200, "sma200", "SMA 200", sma200.value],
  ];
  return defs.filter(([on]) => on).map(([key, label, points]) => ({ key, label, points, style: maStyles.value[key as MaKey] }));
});

/** Дата последнего бара ряда — её показываем рядом с источником. */
const lastBarDate = computed(() => candles.value.at(-1)?.date ?? "");
const obvShown = computed(() => flags.value.obv && obvICalc.value !== null);
const rsShown = computed(() => flags.value.rs && hasRsPane(ticker.value) && rsPoints.value.length > 0);

const chartInput = computed(() => ({
  candles: candles.value,
  overlays: overlays.value.map(({ key, points, style }) => ({ key, points, style })),
  candleStyle: candleStyle.value,
  obvICalc: obvShown.value ? obvICalc.value : null,
  obvFlowPct: flags.value.obvFlowPct,
  rsi: flags.value.rsi ? rsi.value : null,
  rs: rsShown.value ? rsPoints.value : null,
  volume: flags.value.volume ? volume.value : null,
  seriesKind: seriesKind.value,
  unit: unit.value,
}));

// O(1) lookups for the legend: bar date → index, RS date → value.
const dateIndex = computed(() => new Map(candles.value.map((c, i) => [c.date, i])));
const rsByDate = computed(() => new Map(rsPoints.value.map((p: RsPoint) => [p.date, p.value])));
const activeIndex = computed((): number | null => {
  const last = candles.value.length - 1;
  if (last < 0) return null;
  return (hoveredDate.value && dateIndex.value.get(hoveredDate.value)) || last;
});

/** Инкремент на `theme:changed`: цвета индикаторов в легенде идут из токенов. */
const themeTick = ref(0);

const legendIndicators = computed((): LegendIndicator[] => {
  void themeTick.value;
  const index = activeIndex.value;
  const date = index === null ? "" : candles.value[index]?.date ?? "";
  return buildLegendIndicators({
    index,
    overlays: overlays.value.map(({ label, points, style }) => ({ label, points, color: style.color })),
    volume: volume.value, showVolume: flags.value.volume,
    obvICalc: obvICalc.value, showObv: obvShown.value,
    rsi: rsi.value, showRsi: flags.value.rsi,
    atr: atr.value, showAtr: flags.value.atr,
    rsPoints: rsPoints.value, showRs: rsShown.value,
    date, rsByDate: rsByDate.value,
  });
});

const rsWindowsText = computed((): string => (rsShown.value ? rsWindowsTextOf(rsPoints.value) : ""));
const legendCandle = computed(() => legendCandleOf(candles.value, activeIndex.value));

interface Toast { id: string; text: string; error: boolean }

const obvUnavailable = computed(() => flags.value.obv && obvICalc.value === null);
/** Кнопка «Показать» в оси: toggleId совпадает с именем флага. */
function showAxis(toggleId: string): void { patch({ [toggleId]: true }); }

const toasts = computed((): Toast[] => buildToasts({
  tool: tool.value, arity: tool.value ? DRAWING_TOOL_POINTS[tool.value] : undefined,
  draftCount: draft.value.length, selected: selectedId.value !== null,
  obvUnavailable: obvUnavailable.value, rsShown: rsShown.value,
  rsPeerName: rsPeer(ticker.value), rsWindows: rsWindowsText.value,
  customError: customError.value, error: error.value, rsError: rsError.value, drawingError: drawings.error.value,
}));

/** Mount + `theme:changed`: chart and drawing colours come from tokens. */
function applyAllTheme(): void {
  applyTheme();
  drawings.applyDrawingTheme();
  themeTick.value++;
}

/** Активна ли вкладка «График» — от неё зависит авто-пуллинг котировок. */
const tabActive = ref(false);

function onTabChanged(event: Event): void {
  if ((event as CustomEvent<{ tab: string }>).detail?.tab === "chart") {
    tabActive.value = true;
    afterLayout();
    return;
  }
  tabActive.value = false;
}

function afterLayout(): void {
  requestAnimationFrame(() => {
    fit();
    drawings.requestRedraw();
  });
}

/** Приоритет Escape: панель Сигналов/поповер → рисунки → fullscreen. */
function onFullscreenEscape(event: KeyboardEvent): void {
  if (event.key !== "Escape" || !isFullscreen.value) return;
  if (signalsOpen.value || document.querySelector(".tv-popover")) return;
  isFullscreen.value = false;
}

/** Настройка свечей не относится к линейным рядам (доходности, курсы). */
function onCanvasDoubleClick(event: MouseEvent): void {
  const paneH = api.value?.chart.panes()[0]?.getHeight() ?? 0;
  const inMainPlot = seriesKind.value === "ohlc" && chartEl.value !== null && paneH > 0
    && event.clientY - chartEl.value.getBoundingClientRect().top <= paneH;
  if (inMainPlot) candleModalOpen.value = true;
}

const { nextPollAt, lane: quoteLane, barUpdatedAt } = useChartQuotes({
  ticker,
  peer: computed(() => (hasRsPane(ticker.value) ? rsPeer(ticker.value) : "")),
  provider,
  active: tabActive,
  candles,
  tf,
  // Живой бар: ряд слит в useChartQuotes — точечно обновляем серию.
  onQuote: (name: string, quote: LiveQuote) => {
    if (name === ticker.value) updateLastBar(quote);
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
});

onUnmounted(() => {
  document.removeEventListener("theme:changed", applyAllTheme);
  document.removeEventListener("tab:changed", onTabChanged);
  window.removeEventListener("keydown", onFullscreenEscape);
});

watch(isFullscreen, afterLayout);
watch([ticker, tf], resetPriceScale);
// Тема — после render: панели OBV/RSI создаются внутри и нужно красить новые серии.
watch(chartInput, (input) => {
  render(input);
  applyTheme();
});
</script>

<template>
  <div class="tv-shell" :class="{ 'tv-fullscreen': isFullscreen }">
    <ChartToolbar v-model:ticker="ticker" v-model:tf="tf" v-model:provider="provider"
      v-model:series-kind="seriesKind"
      v-model:signals-open="signalsOpen"
      :flags="flags" :verdict="signalReport.verdict"
      :ma-styles="maStyles" @update:ma-style="updateMaStyle" @patch="patch"
      v-model:custom-error="customError" :loading="loading" :source="source"
      :cached="cached" :stale="stale" :lag-days="lagDays" :last-trade-date="lastBarDate" :next-poll-at="nextPollAt" :quote-lane="quoteLane" :bar-updated-at="barUpdatedAt"
      @refresh="refresh(true)" />
    <div class="tv-body">
      <div class="tv-stage">
        <ChartFloatingLegend :ticker="ticker" :loading="loading" :candle="legendCandle"
          :indicators="legendIndicators" :series-kind="seriesKind" :unit="unit" />
        <div ref="chartEl" class="tv-canvas" @dblclick="onCanvasDoubleClick"></div>
        <div v-if="!loading && candles.length === 0" class="tv-empty-state">
          <p>{{ error || `Нет торговых данных для ${ticker} за выбранный период` }}</p>
          <button class="btn btn-secondary btn-sm" type="button" @click="refresh(true)">Обновить</button>
        </div>
        <ChartSignalPanel v-if="signalsOpen" :report="signalReport" @show="showAxis" @close="signalsOpen = false" />
        <ChartCrosshairOverlay :crosshair="crosshair" :unit="unit" />
        <ChartCandleStyleModal v-if="candleModalOpen" :model-value="candleStyle"
          @update:model-value="updateCandleStyle" @reset="resetCandleStyle" @close="candleModalOpen = false" />
        <ChartDrawingStyleBar v-if="selectedId !== null" :color="selectedColor" :opacity="selectedOpacity"
          :show-opacity="selectedTool === 'channel'" @preview="drawings.previewSelectedColor"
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
