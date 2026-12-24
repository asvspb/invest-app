/**
 * @fileoverview Реактивный синглтон- store «Центра настроек графика»: единый ключ
 * invest.chart.settings.v1, дебаунс записи 150 мс, sync по storage-event
 * (spec-chart-settings-center В1). Модульное состояние — один инстанс на вкладку.
 */

import { ref, watch } from "vue";
import {
  CHART_SETTINGS_STORAGE_KEY, loadOrMigrateChartSettings, parseChartSettingsImport,
} from "@shared/chart-settings-migrate";
import {
  DEFAULT_CHART_SETTINGS, type ChartSettings, type ChartSettingsSection,
} from "@shared/chart-settings-types";
import { DEFAULT_CHART_DISPLAY } from "@shared/chart-settings-display";

const settings = ref<ChartSettings>(loadOrMigrateChartSettings());
let writeTimer: ReturnType<typeof setTimeout> | null = null;

function persist(): void {
  if (writeTimer !== null) clearTimeout(writeTimer);
  writeTimer = setTimeout(() => {
    try { localStorage.setItem(CHART_SETTINGS_STORAGE_KEY, JSON.stringify(settings.value)); } catch { /* приватный режим */ }
  }, 150);
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === CHART_SETTINGS_STORAGE_KEY && event.newValue !== null) {
      try { settings.value = JSON.parse(event.newValue) as ChartSettings; } catch { /* битый cross-tab JSON */ }
    }
  });
}

watch(settings, persist, { deep: true });

export function useChartSettings() {
  function updateSection<S extends ChartSettingsSection>(section: S, patch: Partial<ChartSettings[S]>): void {
    settings.value = { ...settings.value, [section]: { ...settings.value[section], ...patch } };
  }

  function resetSection(section: ChartSettingsSection): void {
    if (section === "display") {
      settings.value = { ...settings.value, display: { ...DEFAULT_CHART_DISPLAY } };
      return;
    }
    settings.value = { ...settings.value, [section]: { ...DEFAULT_CHART_SETTINGS[section] } };
  }

  function resetAll(): void {
    settings.value = { ...DEFAULT_CHART_SETTINGS, version: 1 };
  }

  function exportJson(): string {
    return JSON.stringify({
      schema: "invest.chart.settings",
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: settings.value,
    }, null, 2);
  }

  /** Импорт конверта: частичный (только присутствующие секции); throws при чужом формате. */
  function importJson(raw: string): void {
    const sections = parseChartSettingsImport(raw) as Partial<ChartSettings>;
    settings.value = { ...settings.value, ...sections, version: 1 };
  }

  return {
    settings,
    updateSection,
    resetSection,
    resetAll,
    exportJson,
    importJson,
  };
}

/** Синхронная проекция текущих настроек для canvas-рендера (без Vue-реактивности). */
let currentSnapshot: ChartSettings = settings.value;
watch(settings, (value) => { currentSnapshot = value; }, { deep: true, immediate: true });

export function currentChartSettings(): ChartSettings {
  return currentSnapshot;
}
