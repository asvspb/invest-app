<script lang="ts">
export interface StackedBarSegment {
  id: string;
  label: string;
  value: number; // неотрицательное число (₽ или %)
  colorToken?: string; // например "var(--color-series-1)" или "var(--color-success)"
  formattedValue?: string; // опционально готовая подпись ("120 000 ₽")
}
</script>

<script setup lang="ts">
import { computed } from "vue";

const props = withDefaults(
  defineProps<{ segments: StackedBarSegment[]; title?: string; showLegend?: boolean }>(),
  { showLegend: true, title: "" },
);

const visible = computed(() => props.segments.filter((segment) => segment.value > 0));
const total = computed(() => visible.value.reduce((acc, segment) => acc + segment.value, 0));

function pct(value: number): string {
  return total.value > 0 ? ((value / total.value) * 100).toFixed(1) : "0";
}

function segmentStyle(index: number, colorToken?: string): Record<string, string> {
  return { width: `${(visible.value[index]!.value / total.value) * 100}%`,
    background: colorToken ?? `var(--color-series-${(index % 7) + 1})` };
}

function segmentTitle(segment: StackedBarSegment, index: number): string {
  const value = segment.formattedValue ?? String(segment.value);
  return `${segment.label}: ${pct(segment.value)} % (${value}) · серия ${(index % 7) + 1}`;
}

const ariaLabel = computed(() =>
  props.segments.map((s) => `${s.label} ${pct(s.value)} %`).join(", "));
</script>

<template>
  <div v-if="total > 0" class="stacked-bar">
    <span v-if="title" class="stacked-bar-title">{{ title }}</span>
    <div class="stacked-bar-track" role="img" :aria-label="`Структура: ${ariaLabel}`">
      <span v-for="(segment, index) in visible" :key="segment.id" class="stacked-bar-segment"
        :style="segmentStyle(index, segment.colorToken)" :title="segmentTitle(segment, index)">
      </span>
    </div>
    <div v-if="showLegend" class="stacked-bar-legend">
      <span v-for="(segment, index) in visible" :key="segment.id" class="stacked-bar-legend-item">
        <span class="stacked-bar-dot"
          :style="{ background: segment.colorToken ?? `var(--color-series-${(index % 7) + 1})` }"></span>
        {{ segment.label }}
        <span class="tabular-nums stacked-bar-legend-pct">{{ pct(segment.value) }} %</span>
        <span v-if="segment.formattedValue" class="tabular-nums stacked-bar-legend-value">
          {{ segment.formattedValue }}</span>
      </span>
    </div>
  </div>
</template>
