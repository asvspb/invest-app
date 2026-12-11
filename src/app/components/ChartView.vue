<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { calculateEMA, calculateOBV, calculateSMA, type IndicatorPoint } from "@shared/indicators";
import { formatDecimal } from "@shared/format";
import ChartToolbar from "./ChartToolbar.vue";
import SkeletonBlock from "./ui/SkeletonBlock.vue";
import { hasRsPane } from "./chart-tickers";
import { useChartData } from "./useChartData";
import { useChartRender } from "./useChartRender";
import { useChartDrawings } from "./useChartDrawings";

const EMA_PERIOD = 20;
const SMA_FAST_PERIOD = 50;
const SMA_SLOW_PERIOD = 200;

const { ticker, tf, candles, loading, error, rsError, source, cached, stale, refresh, rsPoints } =
  useChartData();

const showEma20 = ref(true);
const showSma50 = ref(false);
const showSma200 = ref(true);
const showObv = ref(false);

const chartEl = ref<HTMLDivElement | null>(null);
const { height, api, mount, render, applyTheme } = useChartRender(chartEl);
const barDates = computed(() => candles.value.map((c) => c.date));
const drawings = useChartDrawings({ api, el: chartEl, ticker, barDates });

/** Enabled overlays in legend order. */
type Overlay = { label: string; points: IndicatorPoint[] };

// Без generic-вызова computed<T>(…): в <script setup> тип-аргумент съедается компилятором SFC.
const overlays = computed((): Overlay[] => {
  const list = [
    { label: `EMA ${EMA_PERIOD}`, on: showEma20.value, points: calculateEMA(candles.value, EMA_PERIOD) },
    { label: `SMA ${SMA_FAST_PERIOD}`, on: showSma50.value, points: calculateSMA(candles.value, SMA_FAST_PERIOD) },
    { label: `SMA ${SMA_SLOW_PERIOD}`, on: showSma200.value, points: calculateSMA(candles.value, SMA_SLOW_PERIOD) },
  ];
  return list.filter((item) => item.on);
});

const obv = computed(() => calculateOBV(candles.value));
const obvUnavailable = computed(() => showObv.value && !obv.value.hasVolume);

const chartInput = computed(() => ({
  candles: candles.value,
  overlays: overlays.value.map((item) => item.points),
  obv: showObv.value && obv.value.hasVolume ? obv.value.points : null,
  rs: hasRsPane(ticker.value) ? rsPoints.value : null,
}));

const legend = computed(() => {
  const first = candles.value[0];
  const last = candles.value.at(-1);
  if (!first || !last) return null;
  return {
    last,
    chgPct: (last.close / first.close - 1) * 100,
    values: overlays.value.map((item) => ({
      label: item.label,
      value: item.points.at(-1)?.value ?? null,
    })),
  };
});

// Знак ставим сами, число берём по модулю — иначе «−-14.58 %» (двойной минус).
const signedPct = (value: number): string =>
  (value > 0 ? "+" : value < 0 ? "−" : "") + formatDecimal(Math.abs(value)) + " %";

/** One handler for mount and `theme:changed`: chart + drawing colours come from tokens. */
function applyAllTheme(): void {
  applyTheme();
  drawings.applyDrawingTheme();
}

onMounted(() => {
  mount();
  applyAllTheme();
  render(chartInput.value);
  document.addEventListener("theme:changed", applyAllTheme);
});

onUnmounted(() => {
  document.removeEventListener("theme:changed", applyAllTheme);
});

// Тема — после render: панели OBV/RS создаются внутри и нужно красить новые серии.
watch(chartInput, (input) => {
  render(input);
  applyTheme();
});
</script>

<template>
  <div class="data-workspace">
    <div class="data-header">
      <div>
        <h2 class="data-title">График</h2>
        <p class="data-meta">свечи D/W/M/Y · EMA 20 · SMA 50/200 · OBV · IMOEX / RGBI</p>
      </div>
      <ChartToolbar v-model:ticker="ticker" v-model:tf="tf" v-model:show-ema20="showEma20"
        v-model:show-sma50="showSma50" v-model:show-sma200="showSma200" v-model:show-obv="showObv"
                :loading="loading" :source="source" :cached="cached" :stale="stale" v-model:tool="drawings.tool.value"
        :has-selection="drawings.selectedId.value !== null" :drawing-error="drawings.error.value"
        @delete-selected="drawings.removeSelected()" @refresh="refresh(true)" />
    </div>

    <section class="data-section">
      <div v-if="legend" class="chart-legend" data-testid="chart-legend">
        <span>
          <span class="chart-legend-strong">{{ ticker }} {{ formatDecimal(legend.last.close) }}</span>
          <span class="chart-legend-date"> · {{ legend.last.date }}</span>
        </span>
        <span :class="legend.chgPct > 0 ? 'num-pos' : legend.chgPct < 0 ? 'num-neg' : ''">
          {{ signedPct(legend.chgPct) }} за период
        </span>
        <span v-for="item in legend.values" :key="item.label">
          {{ item.label }} {{ item.value === null ? "—" : formatDecimal(item.value) }}
        </span>
      </div>
      <!-- Канвас всегда в DOM: createChart падает на null при скрытии через v-if. -->
      <div v-else-if="loading" class="chart-legend">
        <SkeletonBlock variant="table" :rows="2" />
      </div>
      <p v-else class="data-empty">—</p>

      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <div ref="chartEl" class="chart-canvas" :style="{ height: `${height}px` }"></div>
      <p v-if="obvUnavailable" class="data-empty chart-note" role="status">
        Нет данных об объёме для данного инструмента</p>
      <p v-if="rsError" class="form-error chart-note" role="alert">{{ rsError }}</p>
      <p v-else-if="hasRsPane(ticker) && rsPoints.length > 0" class="data-empty chart-note">
        Относительная сила «акции/облигации» (IMOEX к RGBI, старт = 100)</p>
    </section>
  </div>
</template>
