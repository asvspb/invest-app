<script setup lang="ts">
import {
  CHART_CALENDAR_HISTORY_PRESETS, CHART_CALENDAR_UI_TEXT,
  MAX_CALENDAR_HISTORY_MONTHS, MIN_CALENDAR_HISTORY_MONTHS,
  sanitizeChartCalendar,
} from "@shared/chart-settings-calendar";
import { useChartSettings } from "./useChartSettings";

const { settings, updateSection } = useChartSettings();
const cal = () => sanitizeChartCalendar(settings.value.calendar);

function onHistoryMonths(event: Event): void {
  const raw = (event.target as HTMLInputElement).value;
  const parsed = Number(raw);
  updateSection("calendar", { historyMonths: sanitizeChartCalendar({ historyMonths: parsed }).historyMonths });
}

function setHistoryMonths(months: number): void {
  updateSection("calendar", { historyMonths: sanitizeChartCalendar({ historyMonths: months }).historyMonths });
}
</script>

<template>
  <div class="chart-settings-section">
    <label class="chart-settings-row">
      <input type="checkbox" :checked="cal().enabled"
        @change="updateSection('calendar', { enabled: ($event.target as HTMLInputElement).checked })">
      <span>{{ CHART_CALENDAR_UI_TEXT.ENABLED }}</span>
    </label>
    <label class="chart-settings-row">
      <input type="checkbox" :checked="cal().showAll"
        @change="updateSection('calendar', { showAll: ($event.target as HTMLInputElement).checked })">
      <span>{{ CHART_CALENDAR_UI_TEXT.SHOW_ALL }}</span>
    </label>
    <div class="chart-settings-row chart-calendar-history">
      <span>{{ CHART_CALENDAR_UI_TEXT.HISTORY_MONTHS_LABEL }}</span>
      <input class="chart-settings-number" type="number" step="1"
        :min="MIN_CALENDAR_HISTORY_MONTHS" :max="MAX_CALENDAR_HISTORY_MONTHS"
        :value="cal().historyMonths" :disabled="!cal().enabled" @change="onHistoryMonths">
    </div>
    <div class="chart-settings-row chart-calendar-presets">
      <button v-for="m in CHART_CALENDAR_HISTORY_PRESETS" :key="m" type="button"
        class="chart-calendar-preset" :class="{ active: cal().historyMonths === m }"
        :disabled="!cal().enabled" @click="setHistoryMonths(m)">
        {{ m }}{{ CHART_CALENDAR_UI_TEXT.MONTH_SHORT }}
      </button>
    </div>
    <p class="chart-settings-hint">{{ CHART_CALENDAR_UI_TEXT.HISTORY_MONTHS_HINT }}</p>
  </div>
</template>

<style scoped>
.chart-settings-hint {
  margin: 0.25rem 0 0;
  font-size: 0.75rem;
  color: var(--color-text-muted);
}
.chart-settings-number {
  width: 4.5rem;
}
.chart-calendar-presets {
  display: flex;
  gap: 0.25rem;
  flex-wrap: wrap;
}
.chart-calendar-preset {
  padding: 0.1rem 0.45rem;
  font-size: 0.75rem;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
}
.chart-calendar-preset.active {
  border-color: var(--color-primary);
  color: var(--color-primary);
}
.chart-calendar-preset:disabled {
  cursor: default;
  opacity: 0.5;
}
</style>
