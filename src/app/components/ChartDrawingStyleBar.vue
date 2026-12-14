<script setup lang="ts">
import { DRAWING_COLOR_PRESETS } from "@shared/chart-geometry";

defineProps<{
  color: string | null;
  opacity?: number | null;
  showOpacity?: boolean;
  /** Label of the "auto" button (the channel paints itself by the trend). */
  autoLabel?: string;
  /** Hint shown when the colour is set manually (the trend indicator is off). */
  manualHint?: string | null;
}>();

const emit = defineEmits<{
  preview: [color: string | null];
  select: [color: string | null];
  previewOpacity: [opacity: number];
  selectOpacity: [opacity: number];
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
    <input v-if="showOpacity" type="range" min="0" max="0.5" step="0.05" :value="opacity ?? 0.12"
      title="Прозрачность заливки" aria-label="Прозрачность заливки" style="width: 56px; cursor: pointer;"
      @input="emit('previewOpacity', Number(($event.target as HTMLInputElement).value))"
      @change="emit('selectOpacity', Number(($event.target as HTMLInputElement).value))" />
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
    <input v-if="showOpacity" type="range" min="0" max="0.5" step="0.05" :value="opacity ?? 0.12"
      title="Прозрачность заливки" aria-label="Прозрачность заливки" style="width: 56px; cursor: pointer;"
      @input="emit('previewOpacity', Number(($event.target as HTMLInputElement).value))"
      @change="emit('selectOpacity', Number(($event.target as HTMLInputElement).value))" />
    <button
      type="button"
      class="tv-btn tv-btn--sm"
      :class="{ active: color === null }"
      @click="emit('select', null)"
    >
      {{ autoLabel ?? "Авто" }}
    </button>
    <span v-if="manualHint" class="tv-style-hint" role="status">{{ manualHint }}</span>
  </div>
</template>
