<script setup lang="ts">
import { CHART_CALENDAR_UI_TEXT } from "@shared/chart-settings-calendar";
import { useChartSettings } from "./useChartSettings";

const { settings, updateSection } = useChartSettings();
const calendar = (): { enabled: boolean; showAll: boolean } =>
  settings.value.calendar ?? { enabled: true, showAll: false };
</script>

<template>
  <div class="chart-settings-section">
    <label class="chart-settings-row">
      <input type="checkbox" :checked="calendar().enabled"
        @change="updateSection('calendar', { enabled: ($event.target as HTMLInputElement).checked })">
      <span>{{ CHART_CALENDAR_UI_TEXT.ENABLED }}</span>
    </label>
    <label class="chart-settings-row">
      <input type="checkbox" :checked="calendar().showAll"
        @change="updateSection('calendar', { showAll: ($event.target as HTMLInputElement).checked })">
      <span>{{ CHART_CALENDAR_UI_TEXT.SHOW_ALL }}</span>
    </label>
  </div>
</template>
