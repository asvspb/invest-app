<script setup lang="ts">
import type { ChartDrawingTool } from "@shared/chart-geometry";

defineProps<{
  tool: ChartDrawingTool | null;
  hasSelection: boolean;
}>();

const emit = defineEmits<{
  "update:tool": [value: ChartDrawingTool | null];
  deleteSelected: [];
}>();

const SVG_ATTRS = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": 1.75,
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
} as const;

/** Cursor, then one button per drawing tool; the bin sits after a separator. */
const TOOLS: Array<{ value: ChartDrawingTool; label: string }> = [
  { value: "trendline", label: "Линия тренда" },
  { value: "channel", label: "Канал" },
  { value: "fib", label: "Уровни Фибоначчи" },
];
</script>

<template>
  <div class="tv-rail" role="toolbar" aria-label="Инструменты разметки" aria-orientation="vertical">
    <button type="button" class="tv-rail-btn" :aria-pressed="tool === null" title="Курсор"
      aria-label="Курсор" @click="emit('update:tool', null)">
      <svg v-bind="SVG_ATTRS" aria-hidden="true">
        <path d="M4 3l7 17 2.4-7.3L21 10.5 4 3z" /></svg>
    </button>
    <button v-for="item in TOOLS" :key="item.value" type="button" class="tv-rail-btn"
      :aria-pressed="tool === item.value" :title="item.label"
      :aria-label="item.label" @click="emit('update:tool', tool === item.value ? null : item.value)">
      <svg v-if="item.value === 'trendline'" v-bind="SVG_ATTRS" aria-hidden="true">
        <path d="M5 19L19 5" /><circle cx="5" cy="19" r="1.75" /><circle cx="19" cy="5" r="1.75" /></svg>
      <svg v-else-if="item.value === 'channel'" v-bind="SVG_ATTRS" aria-hidden="true">
        <path d="M5 15L19 5M5 20L19 10" /></svg>
      <svg v-else v-bind="SVG_ATTRS" aria-hidden="true">
        <path d="M3 5h18M3 12h18M3 19h18" /><path d="M8 5v14" stroke-dasharray="2 3" /></svg>
    </button>
    <span class="tv-rail-sep" aria-hidden="true"></span>
    <button type="button" class="tv-rail-btn tv-delete" :disabled="!hasSelection" title="Удалить выделенную фигуру"
      aria-label="Удалить выделенную фигуру" @click="emit('deleteSelected')">
      <svg v-bind="SVG_ATTRS" aria-hidden="true">
        <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
    </button>
  </div>
</template>
