<script setup lang="ts">
import { DRAWING_COLOR_PRESETS } from "@shared/chart-geometry";

defineProps<{
  color: string | null;
}>();

const emit = defineEmits<{
  preview: [color: string | null];
  select: [color: string | null];
}>();

function onColorInput(event: Event): void {
  const value = (event.target as HTMLInputElement).value;
  emit("preview", value);
}

function onColorChange(event: Event): void {
  const value = (event.target as HTMLInputElement).value;
  emit("select", value);
}
</script>

<template>
  <div class="tv-style-bar" role="toolbar" aria-label="Цвет фигуры">
    <button
      v-for="preset in DRAWING_COLOR_PRESETS"
      :key="preset"
      type="button"
      class="tv-swatch"
      :class="{ active: color === preset }"
      :style="{ backgroundColor: preset }"
      :aria-label="`Цвет ${preset}`"
      @click="emit('select', preset)"
    />
    <label class="tv-color-pick" title="Свой цвет">
      <input
        type="color"
        :value="color ?? '#2962ff'"
        aria-label="Выбрать произвольный цвет"
        @input="onColorInput"
        @change="onColorChange"
      />
    </label>
    <button
      type="button"
      class="tv-btn tv-btn--sm"
      :class="{ active: color === null }"
      @click="emit('select', null)"
    >
      Авто
    </button>
  </div>
</template>
