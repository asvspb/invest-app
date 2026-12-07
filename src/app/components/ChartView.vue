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
import { relativeStrength, sma } from "@shared/indicators";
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

const chartOptions = {
  layout: { background: { type: "solid" as const, color: "transparent" }, textColor: "#94a3b8" },
  grid: { vertLines: { color: "rgba(148,163,184,0.15)" }, horzLines: { color: "rgba(148,163,184,0.15)" } },
  rightPriceScale: { borderColor: "rgba(148,163,184,0.3)" },
  timeScale: { borderColor: "rgba(148,163,184,0.3)" },
  autoSize: false,
};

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

function createCharts(): void {
  if (!mainEl.value || !rsEl.value) return;
  mainChart = createChart(mainEl.value, { ...chartOptions, width: mainEl.value.clientWidth, height: MAIN_HEIGHT });
  candleSeries = mainChart.addSeries(CandlestickSeries, { upColor: "#16a34a", downColor: "#dc2626", borderVisible: false });
  smaSeries = mainChart.addSeries(LineSeries, { color: "#2563eb", lineWidth: 2, priceLineVisible: false });

  rsChart = createChart(rsEl.value, { ...chartOptions, width: rsEl.value.clientWidth, height: RS_HEIGHT });
  rsSeries = rsChart.addSeries(LineSeries, { color: "#9333ea", lineWidth: 2, priceLineVisible: false });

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
});

onUnmounted(() => {
  observer?.disconnect();
  mainChart?.remove();
  rsChart?.remove();
  mainChart = null;
  rsChart = null;
});

watch([viewCandles, smaPoints, rsPoints], applyData);
</script>

<template>
  <div class="calculator-container">
    <div class="book-head">
      <h2 class="calculator-title">График</h2>
      <div class="chart-controls">
        <select class="form-control form-select" v-model="ticker" aria-label="Индекс">
          <option value="IMOEX">IMOEX</option>
          <option value="RGBI">RGBI</option>
        </select>
        <select class="form-control form-select" v-model="period" aria-label="Период">
          <option value="1y">1 год</option>
          <option value="6m">6 месяцев</option>
        </select>
        <button type="button" class="btn btn-secondary" @click="refresh(true)">Обновить</button>
      </div>
    </div>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <p v-else-if="loading" class="field-hint">загрузка…</p>
    <div ref="mainEl" class="chart-main"></div>
    <p class="field-hint">Относительная сила «акции/облигации» (IMOEX к RGBI, старт = 100)</p>
    <div ref="rsEl" class="chart-rs"></div>
  </div>
</template>
