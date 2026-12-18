<script setup lang="ts">
/**
 * Карточка «История цены и iNAV + бенчмарк» для выбранного БПИФ:
 * контролы, KPI, crosshair-легенда; LWC-жизненный цикл — в useBpifHistoryChart.ts.
 */
import { computed } from "vue";
import { BPIF_HISTORY_UI_TEXT as UI, type BpifHistoryRange } from "@shared/screener-bpif-history";
import type { ScreenerItem } from "@shared/screener-types";
import { useBpifHistory } from "./useBpifHistory";
import { useBpifHistoryChart } from "./useBpifHistoryChart";

const props = defineProps<{ item: ScreenerItem }>();
const emit = defineEmits<{ close: [] }>();

const {
  response, loading, errorText, range, mode, showBenchmark, collapsed,
  summary, chartData, pointByDate, hasInav, hasBenchmark, isStale,
  refresh, toggleCollapsed, setRange, setMode, toggleBenchmark,
} = useBpifHistory(() => props.item);

const { container, crosshair, clearCrosshair } = useBpifHistoryChart({
  chartData, pointByDate, mode, showBenchmark, hasBenchmark, hasInav,
});

const NO_DATA = UI.NO_DATA;

function fmtPct(value: number | null | undefined): string {
  if (value === null || value === undefined) return NO_DATA;
  return `${value > 0 ? "+" : ""}${value.toFixed(2)} %`;
}
function fmtPrice(value: number | null | undefined): string {
  if (value === null || value === undefined) return NO_DATA;
  return value >= 10 ? value.toFixed(2) : value.toFixed(4);
}
function fmtPp(value: number | null | undefined): string {
  if (value === null || value === undefined) return NO_DATA;
  return `${value > 0 ? "+" : ""}${value.toFixed(2)} ${UI.PP}`;
}

const kpi = computed(() => {
  const s = summary.value;
  if (s === null) return null;
  return {
    price: `${fmtPrice(s.firstPrice)} → ${fmtPrice(s.lastPrice)} ₽`,
    priceReturn: fmtPct(s.priceReturnPct),
    inavReturn: fmtPct(s.inavReturnPct),
    bench: s.benchmarkReturnPct === null
      ? NO_DATA
      : `${response.value?.benchmarkLabel ?? UI.SERIES.BENCHMARK}: ${fmtPct(s.benchmarkReturnPct)}`,
    td: fmtPp(s.trackingDiffPp),
    premium: fmtPct(s.latestPremiumPct),
    premiumRange: s.minPremiumPct === null || s.maxPremiumPct === null
      ? NO_DATA
      : `${fmtPct(s.minPremiumPct)} … ${fmtPct(s.maxPremiumPct)}`,
    period: `${s.firstDate} → ${s.lastDate} · ${s.days} ${UI.KPI.DAYS_SHORT}`,
  };
});

const legend = computed(() => {
  const row = crosshair.value.row;
  if (row === null) return null;
  const benchPoint = chartData.value.benchmark.find((point) => point.time === row.date);
  const benchValue = benchPoint?.value ?? null;
  return {
    date: row.date,
    price: row.price === null ? NO_DATA : `${fmtPrice(row.price)} ₽`,
    inav: row.inav === null ? NO_DATA : `${fmtPrice(row.inav)} ₽`,
    hasInav: row.inav !== null,
    premium: row.premiumPct === null ? NO_DATA : fmtPct(row.premiumPct),
    hasPremium: row.premiumPct !== null,
    benchmark: benchValue === null
      ? NO_DATA
      : mode.value === "return" ? fmtPct(benchValue) : `${fmtPrice(benchValue)} ₽`,
    hasBenchmark: benchValue !== null,
  };
});

const RANGES: BpifHistoryRange[] = ["1m", "3m", "6m", "1y"];
</script>

<template>
  <section class="bpif-history" :class="{ 'bpif-history-collapsed': collapsed }">
    <header class="bpif-history-head">
      <div class="bpif-history-title">
        <strong>{{ UI.TITLE }}</strong>
        <span class="bh-badge">{{ props.item.secid }}</span>
        <span v-if="response?.inavId" class="bh-badge">iNAV {{ response.inavId }}</span>
        <span v-if="isStale" class="bh-stale">{{ UI.HINT.STALE }}</span>
      </div>
      <div class="bh-controls">
        <div class="data-seg-group" role="group" :aria-label="UI.RANGE_LABEL">
          <button v-for="r in RANGES" :key="r" type="button" class="data-seg-btn"
            :class="{ 'data-seg-active': range === r }" :aria-pressed="range === r"
            @click="setRange(r)">{{ UI.RANGE[r] }}</button>
        </div>
        <div class="data-seg-group" role="group" :aria-label="UI.MODE_LABEL">
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': mode === 'price' }"
            :aria-pressed="mode === 'price'" @click="setMode('price')">{{ UI.MODE_PRICE }}</button>
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': mode === 'return' }"
            :aria-pressed="mode === 'return'" @click="setMode('return')">{{ UI.MODE_RETURN }}</button>
        </div>
        <button v-if="hasBenchmark" type="button" class="btn btn-secondary btn-sm"
          :class="{ 'bpif-toggle-on': showBenchmark }" :aria-pressed="showBenchmark"
          @click="toggleBenchmark">{{ UI.BENCHMARK_TOGGLE }}</button>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="loading" @click="refresh">
          {{ loading ? "…" : UI.REFRESH }}
        </button>
        <button type="button" class="btn btn-secondary btn-sm" @click="toggleCollapsed">
          {{ collapsed ? UI.EXPAND : UI.COLLAPSE }}
        </button>
        <button type="button" class="btn btn-secondary btn-sm" :aria-label="UI.CLOSE"
          :title="UI.CLOSE" @click="emit('close')">×</button>
      </div>
    </header>

    <template v-if="!collapsed">
      <div v-if="kpi" class="bh-kpi">
        <div class="bh-kpi-cell">
          <span>{{ UI.KPI.PRICE }}</span>
          <strong>{{ kpi.price }}</strong>
          <em>{{ UI.KPI.FUND_RETURN }}: {{ kpi.priceReturn }}</em>
        </div>
        <div class="bh-kpi-cell">
          <span>{{ UI.KPI.INAV }}</span>
          <strong>{{ kpi.inavReturn }}</strong>
          <em v-if="response?.inavFxConverted">{{ UI.HINT.FX }}</em>
        </div>
        <div class="bh-kpi-cell">
          <span>{{ UI.KPI.BENCHMARK }}</span>
          <strong>{{ kpi.bench }}</strong>
          <em>{{ UI.KPI.TD }}: {{ kpi.td }}</em>
        </div>
        <div class="bh-kpi-cell">
          <span>{{ UI.KPI.PREMIUM }}</span>
          <strong>{{ kpi.premium }}</strong>
          <em>{{ UI.KPI.PREMIUM_RANGE }}: {{ kpi.premiumRange }}</em>
        </div>
        <div class="bh-kpi-cell">
          <span>{{ UI.KPI.PERIOD }}</span>
          <strong>{{ kpi.period }}</strong>
        </div>
      </div>

      <p v-if="errorText" class="form-error" role="alert">{{ errorText }}</p>
      <p v-else-if="loading && !summary" class="field-hint">{{ UI.LOADING }}</p>
      <p v-else-if="!summary" class="field-hint">{{ UI.EMPTY }}</p>

      <div class="bh-legend" aria-live="off">
        <template v-if="legend">
          <span class="bh-legend-date">{{ legend.date }}</span>
          <span class="bpif-leg-price">{{ UI.SERIES.PRICE }}: {{ legend.price }}</span>
          <span v-if="legend.hasInav" class="bpif-leg-inav">{{ UI.SERIES.INAV }}: {{ legend.inav }}</span>
          <span v-if="legend.hasPremium" class="bpif-leg-prem">{{ UI.PREMIUM }}: {{ legend.premium }}</span>
          <span v-if="legend.hasBenchmark" class="bpif-leg-bench">{{ UI.SERIES.BENCHMARK }}: {{ legend.benchmark }}</span>
        </template>
        <span v-else class="bh-legend-hint">
          <span class="bpif-leg-price">{{ UI.SERIES.PRICE }}</span>
          <span v-if="hasInav" class="bpif-leg-inav">{{ UI.SERIES.INAV }}</span>
          <span v-if="hasBenchmark && showBenchmark" class="bpif-leg-bench">{{ UI.SERIES.BENCHMARK }}</span>
          · {{ mode === "price" ? UI.MODE_PRICE : UI.MODE_RETURN }}
        </span>
      </div>

      <div ref="container" class="bpif-history-chart" @mouseleave="clearCrosshair"></div>
      <p v-if="response && !hasInav" class="bpif-history-hint">{{ UI.HINT.NO_INAV }}</p>
      <p class="bpif-history-hint">{{ UI.HINT.FOOTNOTE }}</p>
    </template>
  </section>
</template>
