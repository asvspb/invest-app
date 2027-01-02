<script setup lang="ts">
import { computed, ref } from "vue";
import { CHART_SETTINGS_UI_TEXT } from "@shared/chart-settings-types";
import { CHART_DISPLAY_UI_TEXT } from "@shared/chart-settings-display";
import { useChartSettings } from "./useChartSettings";
import ChartSettingsAppearance from "./ChartSettingsAppearance.vue";
import ChartSettingsDrawings from "./ChartSettingsDrawings.vue";
import ChartSettingsAnalysis from "./ChartSettingsAnalysis.vue";
import ChartSettingsDisplay from "./ChartSettingsDisplay.vue";
import ChartSettingsVolumeProfile from "./ChartSettingsVolumeProfile.vue";
import ChartSettingsCalendar from "./ChartSettingsCalendar.vue";
import { CHART_VP_UI_TEXT } from "@shared/chart-settings-vp";
import { CHART_CALENDAR_UI_TEXT } from "@shared/chart-settings-calendar";

const props = defineProps<{ open: boolean; section: string | null }>();
const emit = defineEmits<{ close: [] }>();

const { resetSection, resetAll, exportJson, importJson } = useChartSettings();
const status = ref("");
let statusTimer: ReturnType<typeof setTimeout> | null = null;

function flash(text: string): void {
  status.value = text;
  if (statusTimer !== null) clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { status.value = ""; }, 2500);
}

const RESET_SECTION: Record<string, Parameters<typeof resetSection>[0]> = {
  candles: "candles", drawings: "drawings", analysis: "signals", display: "display",
  volumeProfile: "volumeProfile", calendar: "calendar",
};
function onResetSection(): void {
  const section = RESET_SECTION[active.value] ?? "candles";
  resetSection(section);
  flash(CHART_SETTINGS_UI_TEXT.RESET_SECTION);
}
function onResetAll(): void { resetAll(); flash(CHART_SETTINGS_UI_TEXT.RESET_ALL); }

function onExport(): void {
  try {
    void navigator.clipboard.writeText(exportJson());
    flash(CHART_SETTINGS_UI_TEXT.EXPORT_OK);
  } catch { flash(CHART_SETTINGS_UI_TEXT.EXPORT_FAIL); }
}

const importDraft = ref("");
function onImport(): void {
  try {
    importJson(importDraft.value);
    importDraft.value = "";
    flash(CHART_SETTINGS_UI_TEXT.IMPORT_OK);
  } catch { flash(CHART_SETTINGS_UI_TEXT.IMPORT_FAIL); }
}

/** Короткие подписи вкладок (одна строка, без переноса); полные названия — в заголовках секций. */
const TAB_LABELS: Record<string, string> = {
  candles: "Свечи",
  drawings: "Рисунки",
  analysis: "Сигналы",
  display: "Оверлеи",
  volumeProfile: "Vol. Profile",
  calendar: "События",
};
const tabs = computed(() => [
  { key: "candles", label: TAB_LABELS["candles"] ?? CHART_SETTINGS_UI_TEXT.SECTION_CANDLES },
  { key: "drawings", label: TAB_LABELS["drawings"] ?? CHART_SETTINGS_UI_TEXT.SECTION_DRAWINGS },
  { key: "analysis", label: TAB_LABELS["analysis"] ?? CHART_SETTINGS_UI_TEXT.SECTION_SIGNALS },
  { key: "display", label: TAB_LABELS["display"] ?? CHART_DISPLAY_UI_TEXT.SECTION_OVERLAYS },
  { key: "volumeProfile", label: TAB_LABELS["volumeProfile"] ?? CHART_VP_UI_TEXT.SECTION_TITLE },
  { key: "calendar", label: TAB_LABELS["calendar"] ?? CHART_CALENDAR_UI_TEXT.SECTION_TITLE },
]);
const active = ref<string>(props.section ?? "candles");
</script>

<template>
  <div v-if="open" class="chart-settings-backdrop" @click.self="emit('close')">
    <div class="chart-settings" role="dialog" aria-modal="true" :aria-label="CHART_SETTINGS_UI_TEXT.MODAL_TITLE">
      <div class="chart-settings-head">
        <strong>{{ CHART_SETTINGS_UI_TEXT.MODAL_TITLE }}</strong>
        <button type="button" class="chart-settings-close" aria-label="Закрыть" @click="emit('close')">✕</button>
      </div>
      <div class="chart-settings-tabs" role="tablist">
        <button v-for="tab in tabs" :key="tab.key" type="button" role="tab"
          class="chart-settings-tab" :class="{ active: active === tab.key }"
          @click="active = tab.key">{{ tab.label }}</button>
      </div>
      <div class="chart-settings-body">
        <ChartSettingsAppearance v-if="active === 'candles'" />
        <ChartSettingsDrawings v-else-if="active === 'drawings'" />
        <ChartSettingsAnalysis v-else-if="active === 'analysis'" />
        <ChartSettingsVolumeProfile v-else-if="active === 'volumeProfile'" />
        <ChartSettingsCalendar v-else-if="active === 'calendar'" />
        <ChartSettingsDisplay v-else />
      </div>
      <div class="chart-settings-foot">
        <button type="button" class="btn btn-secondary btn-sm" @click="onResetSection">{{ CHART_SETTINGS_UI_TEXT.RESET_SECTION }}</button>
        <button type="button" class="btn btn-secondary btn-sm" @click="onResetAll">{{ CHART_SETTINGS_UI_TEXT.RESET_ALL }}</button>
        <button type="button" class="btn btn-secondary btn-sm" @click="onExport">{{ CHART_SETTINGS_UI_TEXT.EXPORT }}</button>
        <span v-if="status" class="chart-settings-status" role="status" aria-live="polite">{{ status }}</span>
        <details class="chart-settings-import">
          <summary class="btn btn-secondary btn-sm">{{ CHART_SETTINGS_UI_TEXT.IMPORT }}</summary>
          <div class="chart-settings-import-body">
            <textarea v-model="importDraft" class="form-control" rows="5" :placeholder="CHART_SETTINGS_UI_TEXT.IMPORT_PLACEHOLDER"></textarea>
            <button type="button" class="btn btn-primary btn-sm" @click="onImport">{{ CHART_SETTINGS_UI_TEXT.IMPORT }}</button>
          </div>
        </details>
      </div>
    </div>
  </div>
</template>
