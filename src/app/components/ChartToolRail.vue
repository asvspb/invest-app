<script setup lang="ts">
import type { ChartDrawingTool } from "@shared/chart-geometry";

defineProps<{
  tool: ChartDrawingTool | null;
  hasSelection: boolean;
  /** Полноэкранный режим графика (кнопка внизу рейла). */
  isFullscreen: boolean;
}>();

const emit = defineEmits<{
  "update:tool": [value: ChartDrawingTool | null];
  deleteSelected: [];
  resetScale: [];
  "update:isFullscreen": [value: boolean];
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
    <!-- Вид и масштаб — прижаты к нижнему краю рейла. -->
    <span class="tv-rail-sep tv-rail-sep-end" aria-hidden="true"></span>
    <button type="button" class="tv-rail-btn" aria-label="Сбросить масштаб" title="Сбросить масштаб"
      @click="emit('resetScale')">
      <svg v-bind="SVG_ATTRS" aria-hidden="true">
        <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></svg>
    </button>
    <button type="button" class="tv-rail-btn" :aria-pressed="isFullscreen"
      :aria-label="isFullscreen ? 'Свернуть' : 'Во весь экран'" :title="isFullscreen ? 'Свернуть' : 'Во весь экран'"
      @click="emit('update:isFullscreen', !isFullscreen)">
      <svg v-if="!isFullscreen" v-bind="SVG_ATTRS" aria-hidden="true">
        <path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" /></svg>
      <svg v-else v-bind="SVG_ATTRS" aria-hidden="true">
        <path d="M3 8h5V3M21 8h-5V3M3 16h5v5M21 16h-5v5" /></svg>
    </button>
  </div>
</template>
