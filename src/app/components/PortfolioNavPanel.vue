<script setup lang="ts">
import { computed } from "vue";
import type { NavPoint, NavTrigger } from "./usePortfolioNav";

const props = defineProps<{
  points: NavPoint[];
  current: NavPoint | null;
  trigger: NavTrigger | null;
  recomputing: boolean;
  message: string;
}>();
const emit = defineEmits<{ recompute: [] }>();

const WIDTH = 600;
const HEIGHT = 160;
const PAD = 8;

const series = computed(() => props.points);
const bounds = computed(() => {
  const values = series.value.flatMap((point) => [point.totalReturnIndex, point.hwmPeak]);
  const min = Math.min(...values, 1);
  const max = Math.max(...values, 1.001);
  return { min: min * 0.995, max: max * 1.005 };
});

function x(index: number): number {
  const count = Math.max(1, series.value.length - 1);
  return PAD + (index / count) * (WIDTH - 2 * PAD);
}

function y(value: number): number {
  const { min, max } = bounds.value;
  const ratio = max > min ? (value - min) / (max - min) : 0.5;
  return HEIGHT - PAD - ratio * (HEIGHT - 2 * PAD);
}

const trPath = computed(() => series.value
  .map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)},${y(point.totalReturnIndex).toFixed(1)}`)
  .join(" "));

const hwmPath = computed(() => series.value
  .map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)},${y(point.hwmPeak).toFixed(1)}`)
  .join(" "));

const staleDots = computed(() => series.value
  .map((point, index) => ({ point, cx: x(index), cy: y(point.totalReturnIndex) }))
  .filter((item) => item.point.valuationStale));

const badgeClass = computed(() => {
  const level = props.trigger?.level ?? "normal";
  return `nav-badge nav-badge-${level.toLowerCase()}${props.trigger?.active ? " nav-badge-active" : ""}`;
});
</script>

<template>
  <div class="result">
    <h3 class="tax-title">Динамика портфеля</h3>
    <p v-if="series.length === 0" class="field-hint">
      История NAV появится после первого расчёта (торговый день, после 19:30 МСК).
    </p>
    <template v-else>
      <svg class="nav-chart" :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" role="img"
        aria-label="Индекс доходности и HWM">
        <path :d="hwmPath" class="nav-hwm" fill="none" />
        <path :d="trPath" class="nav-tr" fill="none" />
        <circle v-if="series.length === 1" :cx="x(0)" :cy="y(series[0]!.totalReturnIndex)" r="3"
          class="nav-tr-dot" />
        <circle v-for="(dot, index) in staleDots" :key="index" :cx="dot.cx" :cy="dot.cy" r="2.5"
          class="nav-stale-dot" />
      </svg>
      <p class="field-hint">
        TR: {{ current ? current.totalReturnIndex.toFixed(4) : "—" }};
        HWM: {{ current ? current.hwmPeak.toFixed(4) : "—" }};
        просадка: {{ current ? (current.drawdown * 100).toFixed(2) : "0.00" }} %
      </p>
      <p v-if="current?.valuationStale" class="field-hint">Последний день помечен как stale.</p>
    </template>
    <p :class="badgeClass">{{ trigger?.reasonRu ?? "Просадка в норме" }}</p>
    <p v-if="trigger?.active && trigger.level === 'L1'" class="field-hint">
      Заморозить докупку риска и разобрать декомпозицию просадки по классам.
    </p>
    <p v-if="trigger?.active && trigger.level === 'L2'" class="field-hint">
      Диагностика: кредитный слом vs системная переоценка; план возврата 3 траншами.
    </p>
    <button type="button" class="btn btn-secondary" :disabled="recomputing" @click="emit('recompute')">
      Пересчитать сегодня
    </button>
    <span v-if="message" class="field-hint"> {{ message }}</span>
  </div>
</template>
