<script setup lang="ts">
import { computed } from "vue";

const props = withDefaults(
  defineProps<{ variant: "kpi" | "table" | "chart"; rows?: number }>(),
  { rows: 4 },
);

const TABLE_WIDTHS = ["72%", "58%", "84%", "64%", "76%", "55%"];

const rowsList = computed(() => Array.from({ length: Math.max(1, props.rows) }, (_, i) => i));
const widthFor = (index: number): string => TABLE_WIDTHS[index % TABLE_WIDTHS.length]!;
</script>

<template>
  <div class="skeleton-block" :class="`skeleton-${variant}`" aria-hidden="true">
    <template v-if="variant === 'kpi'">
      <div class="skeleton-kpi-grid">
        <div v-for="i in 4" :key="i" class="skeleton-kpi-card">
          <span class="skeleton-line skeleton-w-sm"></span>
          <span class="skeleton-line skeleton-w-md"></span>
        </div>
      </div>
    </template>
    <template v-else-if="variant === 'table'">
      <span class="skeleton-line skeleton-w-md"></span>
      <div class="skeleton-rows">
        <span v-for="row in rowsList" :key="row" class="skeleton-line"
          :style="{ width: widthFor(row) }"></span>
      </div>
    </template>
    <template v-else>
      <div class="skeleton-chart"></div>
    </template>
  </div>
</template>
