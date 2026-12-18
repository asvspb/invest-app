<script setup lang="ts">
/**
 * Карточка «Динамика тела облигации с момента выпуска»: LWC v5 (свечи/линия),
 * % от номинала или валюта номинала, YTM на левой шкале, KPI-шапка.
 */
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import {
  CandlestickSeries, LineSeries, LineStyle, createChart,
  type CandlestickData, type IChartApi, type ISeriesApi, type LineData, type PriceLine,
  type Time, type WhitespaceData,
} from "lightweight-charts";
import { formatDecimal, formatNumber } from "@shared/format";
import type { BondIssDetails } from "@shared/bond-moex";
import { BOND_HISTORY_UI_TEXT, type BondHistoryPoint } from "@shared/bond-history";
import { readToken } from "./chart-theme";
import { useBondHistory } from "./useBondHistory";

const props = defineProps<{ bond: BondIssDetails }>();
const bondRef = computed(() => props.bond);
const ui = BOND_HISTORY_UI_TEXT;

const {
  loading, errorText, unitMode, chartType, showYtm, rangePreset, isCollapsed,
  points, priceSeries, ytmSeries, parSeries, summary, rangeFrom, pointByDate,
  showParSeries, effectiveShowYtm, isStale,
  refresh, toggleCollapsed, setUnitMode, setChartType, setRange, toggleYtm,
} = useBondHistory(bondRef);

const container = ref<HTMLDivElement | null>(null);
const chart = shallowRef<IChartApi | null>(null);
const candleSeries = shallowRef<ISeriesApi<"Candlestick"> | null>(null);
const lineSeries = shallowRef<ISeriesApi<"Line"> | null>(null);
const ytmSeriesApi = shallowRef<ISeriesApi<"Line"> | null>(null);
const parSeriesApi = shallowRef<ISeriesApi<"Line"> | null>(null);
const parPriceLine = shallowRef<PriceLine | null>(null);
const parPriceLineHost = shallowRef<ISeriesApi<"Candlestick"> | ISeriesApi<"Line"> | null>(null);
const crosshair = ref<{ point: BondHistoryPoint | null; date: string }>({ point: null, date: "" });

const height = 340;
const priceFormat = computed(() => (unitMode.value === "pct"
  ? { type: "custom" as const, formatter: (v: number) => `${v.toFixed(2)} %`, minMove: 0.01 }
  : { type: "price" as const, precision: 2, minMove: 0.01 }));

function themeColors(): { text: string; grid: string; border: string; up: string; down: string; ytm: string; par: string } {
  return {
    text: readToken("--color-text-muted"), grid: readToken("--color-divider"),
    border: readToken("--color-border"), up: readToken("--color-success"),
    down: readToken("--color-danger"), ytm: readToken("--color-fetch"),
    par: readToken("--color-text-secondary"),
  };
}

function buildChart(): void {
  const host = container.value;
  if (host === null) return;
  const c = themeColors();
  const instance = createChart(host, {
    autoSize: true,
    height,
    layout: { background: { color: "transparent" }, textColor: c.text, attributionLogo: false },
    grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
    rightPriceScale: { visible: true, borderColor: c.border },
    leftPriceScale: { visible: false, borderColor: c.border },
    timeScale: { rightOffset: 6, borderColor: c.border },
    crosshair: { mode: 1 },
  });
  chart.value = instance;
  candleSeries.value = instance.addSeries(CandlestickSeries, { priceScaleId: "right" }, 0);
  lineSeries.value = instance.addSeries(LineSeries, { priceScaleId: "right", lineWidth: 2, priceLineVisible: false }, 0);
  ytmSeriesApi.value = instance.addSeries(LineSeries, {
    priceScaleId: "left", lineWidth: 1, crosshairMarkerVisible: false, priceLineVisible: false,
  }, 0);
  parSeriesApi.value = instance.addSeries(LineSeries, {
    priceScaleId: "right", lineWidth: 1, lineStyle: LineStyle.Dashed, priceLineVisible: false,
    crosshairMarkerVisible: false, lastValueVisible: false,
  }, 0);
  instance.subscribeCrosshairMove((param) => {
    const date = typeof param.time === "string" ? param.time : "";
    crosshair.value = { date, point: date === "" ? null : pointByDate.value.get(date) ?? null };
  });
  applyTheme();
  applyData();
}

function applyTheme(): void {
  const instance = chart.value;
  if (instance === null) return;
  const c = themeColors();
  instance.applyOptions({
    layout: { background: { color: "transparent" }, textColor: c.text },
    grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
    rightPriceScale: { borderColor: c.border },
    leftPriceScale: { borderColor: c.border },
    timeScale: { borderColor: c.border },
  });
  candleSeries.value?.applyOptions({ upColor: c.up, downColor: c.down, borderUpColor: c.up,
    borderDownColor: c.down, wickUpColor: c.up, wickDownColor: c.down, priceFormat: priceFormat.value });
  lineSeries.value?.applyOptions({ color: c.up, priceFormat: priceFormat.value });
  ytmSeriesApi.value?.applyOptions({ color: c.ytm });
  parSeriesApi.value?.applyOptions({ color: c.par });
  applyData();
}

function visiblePoints(): BondHistoryPoint[] {
  const from = rangeFrom.value;
  if (from === null) return points.value;
  return points.value.filter((point) => point.date >= from);
}

function applyData(): void {
  const candle = candleSeries.value;
  const line = lineSeries.value;
  const ytm = ytmSeriesApi.value;
  const par = parSeriesApi.value;
  if (candle === null || line === null || ytm === null || par === null) return;
  const visible = visiblePoints();
  const visibleDates = new Set(visible.map((point) => point.date));
  const { candles, line: lineData } = priceSeries.value;
  const inWindow = <T extends { time: string }>(items: T[]): T[] => items.filter((item) => visibleDates.has(item.time));
  candle.applyOptions({ priceFormat: priceFormat.value });
  line.applyOptions({ priceFormat: priceFormat.value });
  candle.setData(chartType.value === "candles" ? inWindow(candles) as CandlestickData<Time>[] : []);
  line.setData(chartType.value === "line" ? inWindow(lineData) as LineData<Time>[] : []);
  ytm.setData(effectiveShowYtm.value ? inWindow(ytmSeries.value) as Array<LineData<Time> | WhitespaceData<Time>> : []);
  par.setData(showParSeries.value ? inWindow(parSeries.value) as LineData<Time>[] : []);
  chart.value?.priceScale("left").applyOptions({ visible: effectiveShowYtm.value });
  applyParLine(visible);
  applyRange();
}

function clearParLine(): void {
  const line = parPriceLine.value;
  const host = parPriceLineHost.value;
  if (line !== null && host !== null) host.removePriceLine(line);
  parPriceLine.value = null;
  parPriceLineHost.value = null;
}

function applyParLine(visible: BondHistoryPoint[]): void {
  clearParLine();
  const last = visible[visible.length - 1];
  if (!last || showParSeries.value || unitMode.value !== "pct") return;
  const host = chartType.value === "candles" ? candleSeries.value : lineSeries.value;
  if (host === null) return;
  parPriceLine.value = host.createPriceLine({
    price: 100, color: themeColors().par, lineWidth: 1, lineStyle: LineStyle.Dashed,
    axisLabelVisible: true, title: ui.PAR_LINE,
  });
  parPriceLineHost.value = host;
}
function applyRange(): void {
  const instance = chart.value;
  if (instance === null) return;
  const from = rangeFrom.value;
  const last = points.value[points.value.length - 1];
  if (from === null || last === undefined || from <= (points.value[0]?.date ?? "")) {
    instance.timeScale().fitContent();
    return;
  }
  instance.timeScale().setVisibleRange({ from: from as Time, to: last.date as Time });
}

function onCrosshairLeave(): void {
  crosshair.value = { point: null, date: "" };
}

const legend = computed(() => {
  const point = crosshair.value.point;
  if (point === null) return null;
  return {
    date: point.date,
    open: point.open, high: point.high, low: point.low, close: point.close,
    face: point.faceValue, unit: point.faceUnit,
    ytm: point.ytm,
  };
});

function pct(value: number): string {
  return `${value.toFixed(2)} %`;
}
function signed(value: number): string {
  return `${value >= 0 ? "+" : ""}${formatDecimal(value)}`;
}

const kpi = computed(() => {
  const s = summary.value;
  if (s === null) return null;
  const currency = unitMode.value === "currency" ? s.currencyLabel : "%";
  return {
    start: `${formatDecimal(s.startPrice)} → ${formatDecimal(s.lastPrice)} ${currency}`,
    change: `${signed(s.changeAbs)} ${currency} (${signed(s.changePct)} %)`,
    min: `${formatDecimal(s.minPrice)} · ${s.minDate}`,
    max: `${formatDecimal(s.maxPrice)} · ${s.maxDate}`,
    distance: `${signed(s.distanceFromParPp)} п.п.`,
    face: s.faceValueChanged
      ? `${formatDecimal(s.firstFaceValue)} → ${formatDecimal(s.lastFaceValue)}`
      : formatDecimal(s.lastFaceValue),
    ytm: s.lastYtm === null ? "—" : `${pct(s.lastYtm)} · покрытие ${s.ytmCoveragePct.toFixed(0)} %`,
  };
});

function onThemeChanged(): void {
  applyTheme();
}

onMounted(() => {
  buildChart();
  document.addEventListener("theme:changed", onThemeChanged);
});

onUnmounted(() => {
  document.removeEventListener("theme:changed", onThemeChanged);
  chart.value?.remove();
  chart.value = null;
});

watch([priceSeries, chartType, rangePreset, effectiveShowYtm, showParSeries, unitMode, points],
  () => applyData());
</script>

<template>
  <section class="bond-history card" :class="{ 'bond-history-collapsed': isCollapsed }">
    <header class="bond-history-head">
      <div>
        <strong>{{ ui.TITLE }}</strong>
        <span class="bh-badge">{{ props.bond.boardId ?? "—" }}</span>
        <span v-if="summary" class="bh-dates">{{ summary.firstDate }} → {{ summary.lastDate }}</span>
        <span v-if="summary" class="bh-days">· {{ formatNumber(summary.tradingDays) }} {{ ui.ROWS }}</span>
        <span v-if="isStale" class="bh-stale">{{ ui.STALE }}</span>
      </div>
      <div class="bh-controls">
        <div class="data-seg-group" role="group" aria-label="Тип графика">
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': chartType === 'candles' }"
            @click="setChartType('candles')">{{ ui.CHART_CANDLES }}</button>
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': chartType === 'line' }"
            @click="setChartType('line')">{{ ui.CHART_LINE }}</button>
        </div>
        <div class="data-seg-group" role="group" aria-label="Единица цены">
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': unitMode === 'pct' }"
            @click="setUnitMode('pct')">{{ ui.UNIT_PCT }}</button>
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': unitMode === 'currency' }"
            @click="setUnitMode('currency')">
            {{ summary?.currencyLabel ?? "₽" }}
          </button>
        </div>
        <div class="data-seg-group" role="group" aria-label="Окно">
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': rangePreset === 'all' }"
            @click="setRange('all')">{{ ui.RANGE_ALL }}</button>
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': rangePreset === '3y' }"
            @click="setRange('3y')">{{ ui.RANGE_3Y }}</button>
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': rangePreset === '1y' }"
            @click="setRange('1y')">{{ ui.RANGE_1Y }}</button>
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': rangePreset === '6m' }"
            @click="setRange('6m')">{{ ui.RANGE_6M }}</button>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" :class="{ 'bh-toggle-on': showYtm }"
          :disabled="summary?.hasYtm !== true" :title="summary?.hasYtm === true ? '' : ui.YTM_DISABLED"
          @click="toggleYtm">{{ ui.YTM }}</button>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="loading" @click="refresh">
          {{ loading ? "…" : ui.REFRESH }}
        </button>
        <button type="button" class="btn btn-secondary btn-sm" @click="toggleCollapsed">
          {{ isCollapsed ? ui.EXPAND : ui.COLLAPSE }}
        </button>
      </div>
    </header>

    <template v-if="!isCollapsed">
      <div v-if="kpi" class="bh-kpi">
        <div class="bh-kpi-cell"><span>{{ ui.KPI_START }}</span><strong>{{ kpi.start }}</strong><em>{{ kpi.change }}</em></div>
        <div class="bh-kpi-cell"><span>{{ ui.KPI_MIN }}</span><strong>{{ kpi.min }}</strong></div>
        <div class="bh-kpi-cell"><span>{{ ui.KPI_MAX }}</span><strong>{{ kpi.max }}</strong></div>
        <div class="bh-kpi-cell"><span>{{ summary?.faceValueChanged ? ui.KPI_PAR_RANGE : ui.KPI_PAR }}</span>
          <strong>{{ kpi.distance }}</strong><em v-if="summary?.faceValueChanged">{{ kpi.face }}</em>
        </div>
        <div class="bh-kpi-cell"><span>{{ ui.KPI_YTM }}</span><strong>{{ kpi.ytm }}</strong></div>
      </div>

      <p v-if="errorText" class="form-error" role="alert">{{ errorText }}</p>
      <p v-else-if="loading && points.length === 0" class="field-hint">{{ ui.LOADING }}</p>
      <p v-else-if="points.length === 0" class="field-hint">{{ ui.EMPTY }}</p>

      <div class="bh-legend" aria-live="off">
        <template v-if="legend">
          <span class="bh-legend-date">{{ legend.date }}</span>
          <span>O {{ formatDecimal(legend.open) }}</span>
          <span>H {{ formatDecimal(legend.high) }}</span>
          <span>L {{ formatDecimal(legend.low) }}</span>
          <span>C {{ formatDecimal(legend.close) }}</span>
          <span v-if="summary?.faceValueChanged">· {{ ui.FACE_UNIT_PREFIX }} {{ formatDecimal(legend.face) }} {{ legend.unit }}</span>
          <span v-if="legend.ytm !== null" class="bh-legend-ytm">· YTM {{ pct(legend.ytm) }}</span>
        </template>
        <span v-else class="bh-legend-hint">{{ unitMode === "pct" ? "% от номинала" : summary?.currencyLabel }} · {{ chartType === "candles" ? ui.CHART_CANDLES : ui.CHART_LINE }}</span>
      </div>

      <div ref="container" class="bh-chart" @mouseleave="onCrosshairLeave"></div>
    </template>
  </section>
</template>
