<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { DRAWING_TOOL_POINTS } from "@shared/chart-geometry";
import { calculateEMA, calculateOBV, calculateSMA, rsChangePct, type IndicatorPoint, type RsPoint } from "@shared/indicators";
import { formatDecimal } from "@shared/format";
import ChartFloatingLegend, { type LegendIndicator } from "./ChartFloatingLegend.vue";
import ChartToolbar, { type MaKey, type MaStyle } from "./ChartToolbar.vue";
import ChartCrosshairOverlay from "./ChartCrosshairOverlay.vue";
import ChartCandleStyleModal from "./ChartCandleStyleModal.vue";
import type { CandleStyle } from "./chart-theme";
import ChartToolRail from "./ChartToolRail.vue";
import ChartDrawingStyleBar from "./ChartDrawingStyleBar.vue";
import { hasRsPane, rsPeer } from "./chart-tickers";
import { overlayColor, lowerColor } from "./chart-theme";
import { useChartData } from "./useChartData";
import { useChartDrawings } from "./useChartDrawings";
import { useChartRender } from "./useChartRender";

const EMA_PERIOD = 20, SMA_FAST_PERIOD = 50, SMA_SLOW_PERIOD = 200;
const DRAW_TOOL_LABELS = { trendline: "линия", channel: "канал", fib: "фибо" };

const { ticker, tf, candles, loading, error, rsError, source, cached, stale, lagDays, seriesKind, unit, refresh, rsPoints } = useChartData();

const showEma20 = ref(true);
const showSma50 = ref(false);
const showSma200 = ref(true);
const showObv = ref(false);
/** Панель относительной силы (IMOEX RS) — включена по умолчанию там, где есть пара. */
const showRs = ref(true);
const isFullscreen = ref(false), customError = ref("");

const chartEl = ref<HTMLDivElement | null>(null);
const { hoveredDate, crosshair, api, mount, render, applyTheme, fit } = useChartRender(chartEl);
const barDates = computed(() => candles.value.map((c) => c.date));
const drawings = useChartDrawings({ api, el: chartEl, ticker, barDates });
const { tool, selectedId, selectedColor, selectedOpacity, selectedTool, draft } = drawings;

const MA_STORAGE_KEY = "chart-ma-styles";
const DEFAULT_MA_STYLES: Record<MaKey, MaStyle> = {
  showEma20: { color: "#2962ff", lineWidth: 2 },
  showSma50: { color: "#00acc1", lineWidth: 2 },
  showSma200: { color: "#ff9800", lineWidth: 2 },
};

function loadMaStyles(): Record<MaKey, MaStyle> {
  try {
    const raw = localStorage.getItem(MA_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MA_STYLES };
    const parsed = JSON.parse(raw) as Partial<Record<MaKey, Partial<MaStyle>>>;
    return {
      showEma20: { ...DEFAULT_MA_STYLES.showEma20, ...parsed.showEma20 },
      showSma50: { ...DEFAULT_MA_STYLES.showSma50, ...parsed.showSma50 },
      showSma200: { ...DEFAULT_MA_STYLES.showSma200, ...parsed.showSma200 },
    };
  } catch {
    return { ...DEFAULT_MA_STYLES };
  }
}

const CANDLE_STORAGE_KEY = "chart-candle-style";
const candleModalOpen = ref(false);

function loadCandleStyle(): CandleStyle {
  try {
    const raw = localStorage.getItem(CANDLE_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as CandleStyle) : {};
  } catch {
    return {};
  }
}

const candleStyle = ref<CandleStyle>(loadCandleStyle());

function updateCandleStyle(next: CandleStyle): void {
  candleStyle.value = next;
  try { localStorage.setItem(CANDLE_STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
}

function resetCandleStyle(): void {
  candleStyle.value = {};
  try { localStorage.removeItem(CANDLE_STORAGE_KEY); } catch { /* ignore */ }
}

const maStyles = ref<Record<MaKey, MaStyle>>(loadMaStyles());

function updateMaStyle(key: MaKey, patch: Partial<MaStyle>): void {
  const next = { ...maStyles.value, [key]: { ...maStyles.value[key], ...patch } };
  maStyles.value = next;
  try { localStorage.setItem(MA_STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
}

/** Enabled overlays in legend order. */
type Overlay = { label: string; points: IndicatorPoint[]; style: MaStyle };
// Без generic-вызова computed<T>(…): в <script setup> тип-аргумент съедается компилятором SFC.
const overlays = computed((): Overlay[] => {
  const list = [
    { label: `EMA ${EMA_PERIOD}`, on: showEma20.value, points: calculateEMA(candles.value, EMA_PERIOD), style: maStyles.value.showEma20 },
    { label: `SMA ${SMA_FAST_PERIOD}`, on: showSma50.value, points: calculateSMA(candles.value, SMA_FAST_PERIOD), style: maStyles.value.showSma50 },
    { label: `SMA ${SMA_SLOW_PERIOD}`, on: showSma200.value, points: calculateSMA(candles.value, SMA_SLOW_PERIOD), style: maStyles.value.showSma200 },
  ];
  return list.filter((item) => item.on);
});

/** Дата последнего бара ряда — её показываем рядом с источником. */
const lastBarDate = computed(() => candles.value.at(-1)?.date ?? "");
const obv = computed(() => calculateOBV(candles.value));
const obvUnavailable = computed(() => showObv.value && !obv.value.hasVolume);
const rsShown = computed(() => showRs.value && hasRsPane(ticker.value) && rsPoints.value.length > 0);

const chartInput = computed(() => ({
  candles: candles.value,
  overlays: overlays.value.map((item) => item.points),
  overlayStyles: overlays.value.map((item) => item.style),
  candleStyle: candleStyle.value,
  obv: showObv.value && obv.value.hasVolume ? obv.value.points : null,
  rs: showRs.value && hasRsPane(ticker.value) ? rsPoints.value : null,
  seriesKind: seriesKind.value,
  unit: unit.value,
}));

// O(1) lookups for the legend: bar date → index, RS date → value; RS pane only for IMOEX/RGBI.
const dateIndex = computed(() => new Map(candles.value.map((c, i) => [c.date, i])));
/** RS values keyed by date. */
const rsByDate = computed(() => new Map(rsPoints.value.map((p: RsPoint) => [p.date, p.value])));
const activeIndex = computed((): number | null => {
  const last = candles.value.length - 1;
  if (last < 0) return null;
  return (hoveredDate.value && dateIndex.value.get(hoveredDate.value)) || last;
});

/** Инкремент на `theme:changed`: цвета индикаторов в легенде идут из токенов. */
const themeTick = ref(0);


function legendValue(points: IndicatorPoint[] | RsPoint[], index: number): number | null {
  return points[index]?.value ?? null;
}

const legendIndicators = computed((): LegendIndicator[] => {
  void themeTick.value;
  const index = activeIndex.value;
  if (index === null) return [];
  const list = overlays.value.map((item) => ({
    label: item.label, value: legendValue(item.points, index), color: item.style.color,
  }));
  if (chartInput.value.obv) {
    list.push({ label: "OBV", value: legendValue(chartInput.value.obv, index), color: lowerColor("obv") });
  }
  const date = candles.value[index]?.date ?? "";
  if (rsShown.value) list.push({ label: "RS", value: rsByDate.value.get(date) ?? null, color: lowerColor("rs") });
  return list;
});

/** Окна метрики RS: стандартные 6 мес и ~30 недель — окно сканера брокера (214 дн). */
const RS_SIX_MONTH_TEXT = "за 6 мес";
const RS_SCANNER_TEXT = "за 30 нед (окно сканера)";
const RS_SCANNER_DAYS = 214;

function fmtChange(change: number): string {
  const sign = change > 0 ? "+" : change < 0 ? "−" : "";
  return `${sign}${formatDecimal(Math.abs(change))} %`;
}

/** «RS …» в подсказке: изменение RS за несколько окон, в %. */
const rsWindowsText = computed((): string => {
  if (!rsShown.value) return "";
  const parts: string[] = [];
  const six = rsChangePct(rsPoints.value);
  if (six !== null) parts.push(`${RS_SIX_MONTH_TEXT}: ${fmtChange(six)}`);
  const scan = rsChangePct(rsPoints.value, RS_SCANNER_DAYS);
  if (scan !== null) parts.push(`${RS_SCANNER_TEXT}: ${fmtChange(scan)}`);
  return parts.join(" · ");
});

const legendCandle = computed(() => {
  const index = activeIndex.value;
  const candle = index === null ? undefined : candles.value[index];
  if (!candle) return null;
  const prevClose = index > 0 ? candles.value[index - 1]?.close : undefined;
  return {
    ...candle,
    chgPct: prevClose ? (candle.close / prevClose - 1) * 100 : null,
    chgAbs: prevClose === undefined ? null : candle.close - prevClose,
  };
});

interface Toast { id: string; text: string; error: boolean }

const toasts = computed((): Toast[] => {
  const list: Toast[] = [];
  if (tool.value) {
    const arity = DRAWING_TOOL_POINTS[tool.value];
    list.push({ id: "draft", error: false,
      text: `${DRAW_TOOL_LABELS[tool.value]}: кликните по графику — точка ${draft.value.length + 1} из ${arity}` });
  } else if (selectedId.value !== null) {
    list.push({ id: "selected", error: false, text: "Перетащите точки · Del — удалить · Esc — снять выделение" });
  }
  if (obvUnavailable.value) list.push({ id: "obv", error: false, text: "Нет данных об объёме для данного инструмента" });
  if (rsShown.value) list.push({ id: "rs", error: false,
    text: `Относительная сила к ${rsPeer(ticker.value)}, старт = 100` + (rsWindowsText.value ? ` · ${rsWindowsText.value}` : "") });
  for (const [id, text] of [["custom", customError.value], ["error", error.value], ["rs", rsError.value], ["drawing", drawings.error.value]] as const) {
    if (text) list.push({ id, text, error: true });
  }
  return list;
});
/** Mount + `theme:changed`: chart and drawing colours come from tokens. */
function applyAllTheme(): void {
  applyTheme();
  drawings.applyDrawingTheme();
  themeTick.value++;
}

/** The tab was display:none at mount (zero-width canvas) → refit in the next frame. */
function onTabChanged(event: Event): void {
  if ((event as CustomEvent<{ tab: string }>).detail?.tab === "chart") afterLayout();
}

function afterLayout(): void {
  requestAnimationFrame(() => {
    fit();
    drawings.requestRedraw();
  });
}

/** Registered after the drawing handler, which consumes Escape while it has an interaction. */
function onFullscreenEscape(event: KeyboardEvent): void {
  // The toolbar popover closes first; it is still in the DOM at this moment.
  if (event.key === "Escape" && isFullscreen.value && !document.querySelector(".tv-popover")) {
    isFullscreen.value = false;
  }
}

/** Настройка свечей не относится к линейным рядам (доходности, курсы). */
function onCanvasDoubleClick(): void {
  if (seriesKind.value === "ohlc") candleModalOpen.value = true;
}

onMounted(() => {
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

// Тема — после render: панели OBV/RS создаются внутри и нужно красить новые серии.
watch(chartInput, (input) => {
  render(input);
  applyTheme();
});
</script>

<template>
  <div class="tv-shell" :class="{ 'tv-fullscreen': isFullscreen }">
    <ChartToolbar v-model:ticker="ticker" v-model:tf="tf" v-model:show-ema20="showEma20"
      v-model:show-sma50="showSma50" v-model:show-sma200="showSma200" v-model:show-obv="showObv"
      v-model:show-rs="showRs"
      :ma-styles="maStyles" @update:ma-style="updateMaStyle"
      v-model:is-fullscreen="isFullscreen" v-model:custom-error="customError" :loading="loading" :source="source"
      :cached="cached" :stale="stale" :lag-days="lagDays" :last-trade-date="lastBarDate"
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
        <ChartCrosshairOverlay :crosshair="crosshair" :unit="unit" />
        <ChartCandleStyleModal v-if="candleModalOpen" :model-value="candleStyle"
          @update:model-value="updateCandleStyle" @reset="resetCandleStyle" @close="candleModalOpen = false" />
        <ChartDrawingStyleBar
          v-if="selectedId !== null"
          :color="selectedColor"
          :opacity="selectedOpacity"
          :show-opacity="selectedTool === 'channel'"
          @preview="drawings.previewSelectedColor"
          @select="drawings.setSelectedColor"
          @preview-opacity="drawings.previewSelectedOpacity"
          @select-opacity="drawings.setSelectedOpacity"
        />
        <div class="tv-toast-layer" data-testid="chart-drawing-hint">
          <div v-for="item in toasts" :key="item.id" class="tv-toast"
            :class="{ 'tv-toast-error': item.error }" :role="item.error ? 'alert' : undefined">
            {{ item.text }}</div>
        </div>
      </div>
      <ChartToolRail v-model:tool="tool" :has-selection="selectedId !== null"
        @delete-selected="drawings.removeSelected()" />
    </div>
  </div>
</template>
