<script setup lang="ts">
import { computed, ref } from "vue";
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
const GRID_LINES = 3;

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

const gridRows = computed(() => {
  const { min, max } = bounds.value;
  return Array.from({ length: GRID_LINES }, (_, i) => {
    const value = min + ((max - min) * (i + 1)) / (GRID_LINES + 1);
    return { value, cy: y(value) };
  });
});

const badgeClass = computed(() => {
  const level = props.trigger?.level ?? "normal";
  return `nav-badge nav-badge-${level.toLowerCase()}${props.trigger?.active ? " nav-badge-active" : ""}`;
});

// ===== Hover crosshair =====
const hoverIndex = ref<number | null>(null);
const svgEl = ref<SVGSVGElement | null>(null);

const readoutPoint = computed<NavPoint | null>(() => {
  if (series.value.length === 0) return null;
  const index = hoverIndex.value !== null ? hoverIndex.value : series.value.length - 1;
  return series.value[index] ?? null;
});

function onPointerMove(event: PointerEvent): void {
  const svg = svgEl.value;
  if (!svg || series.value.length === 0) return;
  const rect = svg.getBoundingClientRect();
  const scaleX = WIDTH / rect.width;
  const chartX = (event.clientX - rect.left) * scaleX;
  const count = series.value.length;
  const innerX = Math.min(Math.max(chartX - PAD, 0), WIDTH - 2 * PAD);
  hoverIndex.value = Math.round((innerX / (WIDTH - 2 * PAD)) * (count - 1));
}

function onPointerLeave(): void {
  hoverIndex.value = null;
}

const crosshairX = computed(() =>
  hoverIndex.value !== null ? x(hoverIndex.value) : null);
const crosshairTrY = computed(() =>
  hoverIndex.value !== null ? y(series.value[hoverIndex.value]!.totalReturnIndex) : null);
const crosshairHwmY = computed(() =>
  hoverIndex.value !== null ? y(series.value[hoverIndex.value]!.hwmPeak) : null);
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
      <div class="nav-readout" aria-hidden="false">
        <template v-if="readoutPoint">
          <span class="nav-readout-date">{{ readoutPoint.asOfDate }}</span>
          <span>TR <b class="tabular-nums">{{ readoutPoint.totalReturnIndex.toFixed(4) }}</b></span>
          <span>HWM <b class="tabular-nums">{{ readoutPoint.hwmPeak.toFixed(4) }}</b></span>
          <span>просадка <b class="tabular-nums">{{ (readoutPoint.drawdown * 100).toFixed(2) }} %</b></span>
        </template>
      </div>
      <svg ref="svgEl" class="nav-chart" :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" role="img"
        aria-label="Индекс доходности и HWM" @pointermove="onPointerMove" @pointerleave="onPointerLeave">
        <line v-for="(row, index) in gridRows" :key="`g${index}`" class="nav-grid-line"
          :x1="PAD" :x2="WIDTH - PAD" :y1="row.cy" :y2="row.cy" />
        <text class="nav-axis-label" :x="PAD + 2" :y="y(bounds.max) + 10">{{ bounds.max.toFixed(3) }}</text>
        <text class="nav-axis-label" :x="PAD + 2" :y="HEIGHT - PAD - 2">{{ bounds.min.toFixed(3) }}</text>
        <text class="nav-axis-label" :x="WIDTH - PAD" :y="HEIGHT - 1" text-anchor="end">
          {{ series.at(-1)?.asOfDate }}</text>
        <path :d="hwmPath" class="nav-hwm" fill="none" />
        <path :d="trPath" class="nav-tr" fill="none" />
        <circle v-if="series.length === 1" :cx="x(0)" :cy="y(series[0]!.totalReturnIndex)" r="3"
          class="nav-tr-dot" />
        <circle v-for="(dot, index) in staleDots" :key="index" :cx="dot.cx" :cy="dot.cy" r="2.5"
          class="nav-stale-dot" />
        <template v-if="crosshairX !== null">
          <line class="nav-crosshair" :x1="crosshairX" :x2="crosshairX" :y1="PAD" :y2="HEIGHT - PAD" />
          <circle class="nav-hover-dot" :cx="crosshairX" :cy="crosshairTrY" r="3.5" />
          <circle class="nav-hover-dot-hwm" :cx="crosshairX" :cy="crosshairHwmY" r="3.5" />
        </template>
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
