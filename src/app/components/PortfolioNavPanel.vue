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
const HEIGHT = 220;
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
  <section class="pf-section">
    <div class="pf-section-head">
      <h3>Динамика портфеля (NAV)</h3>
      <button type="button" class="btn btn-secondary btn-sm" :disabled="recomputing"
        @click="emit('recompute')">
        {{ recomputing ? "Пересчёт…" : "Пересчитать сегодня" }}
      </button>
    </div>
    <p v-if="series.length === 0" class="pf-section-meta">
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
      <p class="nav-legend pf-section-meta">
        — TR (индекс доходности) · -- HWM (пик)<template v-if="staleDots.length > 0"> · точки = stale-переоценка</template>
      </p>
      <div class="pf-nav-metrics">
        <div class="pf-nav-metric">
          <span class="pf-kpi-label">TR</span>
          <span class="tabular-nums">{{ current ? current.totalReturnIndex.toFixed(4) : "—" }}</span>
        </div>
        <div class="pf-nav-metric">
          <span class="pf-kpi-label">HWM</span>
          <span class="tabular-nums">{{ current ? current.hwmPeak.toFixed(4) : "—" }}</span>
        </div>
        <div class="pf-nav-metric">
          <span class="pf-kpi-label">Просадка</span>
          <span class="tabular-nums">{{ current ? `${(current.drawdown * 100).toFixed(2)} %` : "—" }}</span>
        </div>
        <div class="pf-nav-metric">
          <span class="pf-kpi-label">Статус</span>
          <span>{{ trigger?.reasonRu ?? "Просадка в норме" }}</span>
        </div>
      </div>
      <p v-if="current?.valuationStale" class="pf-section-meta">Последний день помечен как stale.</p>
    </template>
    <p v-if="trigger?.active" :class="badgeClass">{{ trigger.reasonRu }}</p>
    <p v-if="trigger?.active && trigger.level === 'L1'" class="pf-section-meta">
      Заморозить докупку риска и разобрать декомпозицию просадки по классам.
    </p>
    <p v-if="trigger?.active && trigger.level === 'L2'" class="pf-section-meta">
      Диагностика: кредитный слом vs системная переоценка; план возврата 3 траншами.
    </p>
    <p v-if="message" class="pf-section-meta">{{ message }}</p>
  </section>
</template>
