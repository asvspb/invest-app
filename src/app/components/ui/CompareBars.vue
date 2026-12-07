<script lang="ts">
export interface CompareBarItem {
  id: string;
  label: string;
  value: number; // может быть отрицательным — шкала по Math.abs, знак в formattedValue
  formattedValue: string;
  highlight?: boolean; // победитель / лучший вариант
  badge?: string; // опц. короткая метка ("выгоднее", "минимум издержек")
}
</script>

<script setup lang="ts">
import { computed } from "vue";

const props = withDefaults(defineProps<{ items: CompareBarItem[]; title?: string }>(), {
  title: "",
});

const maxAbs = computed(() => Math.max(...props.items.map((item) => Math.abs(item.value)), 0));

function width(item: CompareBarItem): string {
  return maxAbs.value > 0 ? `${(Math.abs(item.value) / maxAbs.value) * 100}%` : "0%";
}

function barColor(item: CompareBarItem): string {
  if (item.highlight) return "var(--color-success)";
  return item.value < 0 ? "var(--color-danger)" : "var(--color-primary)";
}
</script>

<template>
  <div v-if="items.length > 0" class="compare-bars">
    <span v-if="title" class="compare-bars-title">{{ title }}</span>
    <div v-for="item in items" :key="item.id" class="compare-bars-row">
      <span class="compare-bars-label">{{ item.label }}</span>
      <span class="compare-bars-track">
        <span class="compare-bars-fill" :class="{ 'compare-bars-win': item.highlight }"
          :style="{ width: width(item), background: barColor(item) }"></span>
      </span>
      <span class="compare-bars-value tabular-nums">
        {{ item.formattedValue }}
        <span v-if="item.badge" class="compare-bars-badge">{{ item.badge }}</span>
      </span>
    </div>
  </div>
</template>
