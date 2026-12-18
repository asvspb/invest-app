<script setup lang="ts">
/**
 * Карточка «Динамика тела облигации с момента выпуска»: контролы, KPI,
 * crosshair-легенда. Весь LWC v5-жизненный цикл — в useBondHistoryChart.ts.
 */
import { computed } from "vue";
import { formatDecimal, formatNumber } from "@shared/format";
import type { BondIssDetails } from "@shared/bond-moex";
import { BOND_HISTORY_UI_TEXT, formatFaceUnit } from "@shared/bond-history";
import { useBondHistory } from "./useBondHistory";
import { useBondHistoryChart } from "./useBondHistoryChart";

const props = defineProps<{ bond: BondIssDetails }>();
const ui = BOND_HISTORY_UI_TEXT;
const faceLabel = computed(() => formatFaceUnit(props.bond.faceUnit));
const history = useBondHistory(computed(() => props.bond));
const {
  loading, errorText, unitMode, chartType, showYtm, rangePreset, isCollapsed,
  points, summary, isStale,
  refresh, toggleCollapsed, setUnitMode, setChartType, setRange, toggleYtm,
} = history;
const { container, crosshair, clearCrosshair } = useBondHistoryChart(history);

function pct(value: number): string {
  return `${value.toFixed(2)} %`;
}
function signed(value: number): string {
  return `${value >= 0 ? "+" : ""}${formatDecimal(value)}`;
}

const legend = computed(() => {
  const point = crosshair.value.point;
  if (point === null) return null;
  const fx = unitMode.value === "rub" && typeof point.fxRate === "number" && point.fxRate > 0
    ? point.fxRate : null;
  return {
    date: point.date,
    open: point.open, high: point.high, low: point.low, close: point.close,
    face: point.faceValue, unit: point.faceUnit, ytm: point.ytm,
    fxLine: fx === null ? null : `${ui.LEGEND_CBR}: ${formatDecimal(fx)} ₽`,
    nominalRub: fx === null ? null : `${ui.LEGEND_NOMINAL}: ${formatDecimal(point.faceValue * fx)} ₽`,
  };
});

const kpi = computed(() => {
  const s = summary.value;
  if (s === null) return null;
  const currency = unitMode.value === "pct" ? "%" : unitMode.value === "rub" ? "₽" : s.currencyLabel;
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
            {{ faceLabel }}
          </button>
          <button v-if="summary?.isFx" type="button" class="data-seg-btn"
            :class="{ 'data-seg-active': unitMode === 'rub' }" :disabled="summary?.hasRubFx !== true"
            :title="summary?.hasRubFx === true ? '' : ui.UNIT_RUB_DISABLED_TITLE"
            @click="setUnitMode('rub')">{{ ui.UNIT_RUB }}</button>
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
          <span v-if="legend.fxLine">· {{ legend.fxLine }}</span>
          <span v-if="legend.nominalRub">· {{ legend.nominalRub }}</span>
          <span v-if="legend.ytm !== null" class="bh-legend-ytm">· YTM {{ pct(legend.ytm) }}</span>
        </template>
        <span v-else class="bh-legend-hint">{{ unitMode === "pct" ? "% от номинала" : unitMode === "rub" ? ui.UNIT_RUB : faceLabel }} · {{ chartType === "candles" ? ui.CHART_CANDLES : ui.CHART_LINE }}</span>
      </div>

      <div ref="container" class="bh-chart" @mouseleave="clearCrosshair"></div>
    </template>
  </section>
</template>
