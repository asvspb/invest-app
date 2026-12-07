<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import {
  CandlestickSeries,
  LineSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from "lightweight-charts";
import { formatDecimal } from "@shared/format";
import { relativeStrength, sma } from "@shared/indicators";
import SkeletonBlock from "./ui/SkeletonBlock.vue";
import { useChartData } from "./useChartData";

const SMA_PERIOD = 200;
const MAIN_HEIGHT = 420;
const RS_HEIGHT = 120;

const { ticker, period, imoex, rgbi, loading, error, refresh, viewCandles, viewSmaSource } =
  useChartData();

const mainEl = ref<HTMLDivElement | null>(null);
const rsEl = ref<HTMLDivElement | null>(null);
let mainChart: IChartApi | null = null;
let rsChart: IChartApi | null = null;
let candleSeries: ISeriesApi<"Candlestick"> | null = null;
let smaSeries: ISeriesApi<"Line"> | null = null;
let rsSeries: ISeriesApi<"Line"> | null = null;
let observer: ResizeObserver | null = null;
let syncingRange = false;

interface ChartTheme {
  textColor: string;
  gridColor: string;
  borderColor: string;
  upColor: string;
  downColor: string;
  smaColor: string;
  rsColor: string;
}

/** Цвета графика читаются из CSS-токенов — 0 хардкода hex. */
function readChartTheme(): ChartTheme {
  const cs = getComputedStyle(document.documentElement);
  const read = (name: string): string => cs.getPropertyValue(name).trim() || "transparent";
  return {
    textColor: read("--color-text-muted"),
    gridColor: read("--color-divider"),
    borderColor: read("--color-border"),
    upColor: read("--color-success"),
    downColor: read("--color-danger"),
    smaColor: read("--color-primary"),
    rsColor: read("--color-fetch"),
  };
}

function applyTheme(): void {
  if (!mainChart || !rsChart) return;
  const t = readChartTheme();
  const axes = {
    layout: { background: { type: "solid" as const, color: "transparent" }, textColor: t.textColor },
    grid: { vertLines: { color: t.gridColor }, horzLines: { color: t.gridColor } },
    rightPriceScale: { borderColor: t.borderColor },
    timeScale: { borderColor: t.borderColor },
    autoSize: false,
  };
  mainChart.applyOptions({ ...axes, width: mainEl.value?.clientWidth, height: MAIN_HEIGHT });
  candleSeries?.applyOptions({
    upColor: t.upColor, downColor: t.downColor, wickUpColor: t.upColor, wickDownColor: t.downColor,
    borderVisible: false,
  });
  smaSeries?.applyOptions({ color: t.smaColor, lineWidth: 2, priceLineVisible: false });
  rsChart.applyOptions({ ...axes, width: rsEl.value?.clientWidth, height: RS_HEIGHT });
  rsSeries?.applyOptions({ color: t.rsColor, lineWidth: 2, priceLineVisible: false });
}

function syncRange(source: IChartApi, target: IChartApi): void {
  source.timeScale().subscribeVisibleLogicalRangeChange((range) => {
    if (!range || syncingRange || rsPoints.value.length === 0) return;
    syncingRange = true;
    try {
      target.timeScale().setVisibleLogicalRange(range);
    } finally {
      syncingRange = false;
    }
  });
}

const smaPoints = computed(() => {
  const points = sma(viewSmaSource.value, SMA_PERIOD);
  const last = points.length > 0 ? points[points.length - 1]?.date : undefined;
  const days = period.value === "1y" ? 365 : 180;
  const cutoff = last
    ? new Date(Date.parse(last) - days * 86_400_000).toISOString().slice(0, 10)
    : "";
  return points.filter((p) => p.value !== null && p.date >= cutoff);
});

const rsPoints = computed(() => {
  // RS всегда IMOEX к RGBI, независимо от выбранного индекса; база — первая дата
  // отображаемого периода, поэтому линия начинается со 100.
  const last = imoex.value.at(-1)?.date;
  if (!last) return [];
  const days = period.value === "1y" ? 365 : 180;
  const cutoff = new Date(Date.parse(last) - days * 86_400_000).toISOString().slice(0, 10);
  return relativeStrength(
    imoex.value.filter((p) => p.date >= cutoff),
    rgbi.value.filter((p) => p.date >= cutoff),
  );
});

const legend = computed(() => {
  const candles = viewCandles.value;
  if (candles.length === 0) return null;
  const first = candles[0];
  const last = candles.at(-1);
  if (!first || !last) return null;
  const chgPct = (last.close / first.close - 1) * 100;
  const lastSma = smaPoints.value.at(-1);
  const smaValue = lastSma?.value ?? null;
  const smaOffset =
    smaValue === null || smaValue === undefined ? null : (last.close / smaValue - 1) * 100;
  return { last, chgPct, smaValue, smaOffset };
});

// Знак ставим сами, число берём по модулю — иначе «−-14.58 %» (двойной минус).
const signedPct = (value: number): string =>
  (value > 0 ? "+" : value < 0 ? "−" : "") + formatDecimal(Math.abs(value)) + " %";

function createCharts(): void {
  if (!mainEl.value || !rsEl.value) return;
  mainChart = createChart(mainEl.value, { width: mainEl.value.clientWidth, height: MAIN_HEIGHT });
  candleSeries = mainChart.addSeries(CandlestickSeries, { borderVisible: false });
  smaSeries = mainChart.addSeries(LineSeries, { lineWidth: 2, priceLineVisible: false });

  rsChart = createChart(rsEl.value, { width: rsEl.value.clientWidth, height: RS_HEIGHT });
  rsSeries = rsChart.addSeries(LineSeries, { lineWidth: 2, priceLineVisible: false });

  applyTheme();
  if (mainChart && rsChart) {
    syncRange(mainChart, rsChart);
    syncRange(rsChart, mainChart);
  }

  observer = new ResizeObserver(() => {
    // Панель таба скрыта при монтировании (clientWidth = 0): после появления
    // нужно заново применить ширину И подогнать масштаб, иначе свечи сжимаются вправо.
    if (mainEl.value && mainChart) {
      mainChart.applyOptions({ width: mainEl.value.clientWidth });
      mainChart.timeScale().fitContent();
    }
    if (rsEl.value && rsChart) {
      rsChart.applyOptions({ width: rsEl.value.clientWidth });
      rsChart.timeScale().fitContent();
    }
  });
  observer.observe(mainEl.value);
  observer.observe(rsEl.value);
}

function applyData(): void {
  if (!candleSeries || !smaSeries || !rsSeries) return;
  candleSeries.setData(viewCandles.value.map((p) => ({ ...p, time: p.date as Time })));
  smaSeries.setData(smaPoints.value.map((p) => ({ time: p.date as Time, value: p.value ?? 0 })));
  rsSeries.setData(rsPoints.value.map((p) => ({ time: p.date as Time, value: p.value })));
  mainChart?.timeScale().fitContent();
  rsChart?.timeScale().fitContent();
}

onMounted(() => {
  createCharts();
  applyData();
  document.addEventListener("theme:changed", applyTheme);
});

onUnmounted(() => {
  document.removeEventListener("theme:changed", applyTheme);
  observer?.disconnect();
  mainChart?.remove();
  rsChart?.remove();
  mainChart = null;
  rsChart = null;
});

watch([viewCandles, smaPoints, rsPoints], applyData);
</script>

<template>
  <div class="data-workspace">
    <div class="data-header">
      <div>
        <h2 class="data-title">График</h2>
        <p class="data-meta">дневные свечи MOEX · SMA-200 · относительная сила IMOEX / RGBI</p>
      </div>
      <div class="data-actions">
        <div class="data-seg-group" role="group" aria-label="Выбор индекса">
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': ticker === 'IMOEX' }"
            :aria-pressed="ticker === 'IMOEX'" @click="ticker = 'IMOEX'">IMOEX</button>
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': ticker === 'RGBI' }"
            :aria-pressed="ticker === 'RGBI'" @click="ticker = 'RGBI'">RGBI</button>
        </div>
        <div class="data-seg-group" role="group" aria-label="Выбор периода">
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': period === '6m' }"
            :aria-pressed="period === '6m'" @click="period = '6m'">6М</button>
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': period === '1y' }"
            :aria-pressed="period === '1y'" @click="period = '1y'">1Г</button>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="loading" @click="refresh(true)">
          Обновить</button>
      </div>
    </div>

    <section class="data-section">
      <div v-if="legend" class="chart-legend">
        <span>
          <span class="chart-legend-strong">{{ ticker }} {{ formatDecimal(legend.last.close) }}</span>
          <span class="chart-legend-date"> · {{ legend.last.date }}</span>
        </span>
        <span :class="legend.chgPct > 0 ? 'num-pos' : legend.chgPct < 0 ? 'num-neg' : ''">
          {{ signedPct(legend.chgPct) }} за период
        </span>
        <span>
          SMA-200 {{ legend.smaValue === null || legend.smaValue === undefined
            ? "—" : formatDecimal(legend.smaValue) }}
        </span>
        <span v-if="legend.smaOffset !== null"
          :class="legend.smaOffset > 0 ? 'num-pos' : 'num-neg'">
          {{ legend.smaOffset > 0 ? "выше" : "ниже" }} SMA-200 ({{ signedPct(legend.smaOffset) }})
        </span>
      </div>
      <!-- Скелетон только в зоне легенды: канвасы mainEl/rsEl всегда в DOM,
           иначе createChart упадёт на null при скрытии через v-if. -->
      <div v-else-if="loading" class="chart-legend">
        <SkeletonBlock variant="table" :rows="2" />
      </div>
      <p v-else class="data-empty">—</p>

      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <div ref="mainEl" class="chart-canvas"></div>
      <p class="data-empty">Относительная сила «акции/облигации» (IMOEX к RGBI, старт = 100)</p>
      <div ref="rsEl" class="chart-canvas-rs"></div>
    </section>
  </div>
</template>
