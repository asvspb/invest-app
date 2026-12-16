<script setup lang="ts">
import { CHART_SETTINGS_UI_TEXT, DRAWING_TOOL_LABELS_RU, type ChartDrawingsSettings } from "@shared/chart-settings-types";
import { useChartSettings } from "./useChartSettings";

const { settings, updateSection } = useChartSettings();
const TOOLS = Object.keys(DRAWING_TOOL_LABELS_RU) as Array<keyof ChartDrawingsSettings>;
const LINE_WIDTHS: Array<1 | 2 | 3 | 4> = [1, 2, 3, 4];

function patch(key: keyof ChartDrawingsSettings, part: Partial<ChartDrawingsSettings[typeof key]>): void {
  updateSection("drawings", { [key]: { ...settings.value.drawings[key], ...part } } as never);
}
</script>

<template>
  <section class="chart-settings-section">
    <h5>{{ CHART_SETTINGS_UI_TEXT.SECTION_DRAWINGS }}</h5>
    <p class="field-hint">{{ CHART_SETTINGS_UI_TEXT.DRAWINGS_LOCAL_NOTE }}</p>
    <div v-for="key in TOOLS" :key="key" class="chart-settings-tool">
      <strong>{{ DRAWING_TOOL_LABELS_RU[key] }}</strong>
      <label class="chart-settings-row">
        <span>Цвет</span>
        <input type="color" class="chart-settings-color" :value="settings.drawings[key].color ?? '#2962ff'"
          @input="patch(key, { color: ($event.target as HTMLInputElement).value })">
        <button type="button" class="link-btn" @click="patch(key, { color: null })">{{ CHART_SETTINGS_UI_TEXT.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row">
        <span>Толщина</span>
        <select class="form-control form-select chart-settings-width" :value="settings.drawings[key].lineWidth"
          @change="patch(key, { lineWidth: Number(($event.target as HTMLSelectElement).value) as 1 | 2 | 3 | 4 })">
          <option v-for="w in LINE_WIDTHS" :key="w" :value="w">{{ w }} px</option>
        </select>
      </label>
      <label v-if="key === 'channel'" class="chart-settings-row">
        <span>Заливка, 0–1</span>
        <input type="number" class="form-control" step="0.05" min="0" max="1"
          :value="settings.drawings.channel.fillOpacity ?? ''"
          @change="patch('channel', { fillOpacity: ($event.target as HTMLInputElement).value === '' ? null : Number(($event.target as HTMLInputElement).value) })">
      </label>
    </div>
  </section>
</template>
