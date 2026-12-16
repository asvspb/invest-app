<script setup lang="ts">
import { computed } from "vue";
import { OBV_ICALC_DEFAULTS } from "@shared/obv-icalc";
import { CHART_SETTINGS_UI_TEXT } from "@shared/chart-settings-types";
import { useChartSettings } from "./useChartSettings";

const { settings, updateSection, resetSection } = useChartSettings();
const obv = computed(() => settings.value.signals.obv);
const obvCustom = computed(() => JSON.stringify(obv.value) !== JSON.stringify(CHART_SETTINGS_UI_TEXT && OBV_ICALC_DEFAULTS_MATCH));

// Совпадение с калиброванными значениями (по полям секции).
const OBV_KEYS = ["volCapPeriod", "volCapMult", "window", "maLen", "bbMult"] as const;
const OBV_MATCH = computed(() => OBV_KEYS.every((k) => obv.value[k] === (OBV_ICALC_DEFAULTS as unknown as Record<string, number>)[k]));
const obvIsCustom = computed(() => !OBV_MATCH.value);
function obvField(key: typeof OBV_KEYS[number], value: string): void {
  const num = Number(value);
  if (Number.isFinite(num)) updateSection("signals", { obv: { ...obv.value, [key]: num } });
}
</script>

<template>
  <section class="chart-settings-section">
    <h5>{{ CHART_SETTINGS_UI_TEXT.SECTION_SIGNALS }}</h5>
    <p class="field-hint">{{ CHART_SETTINGS_UI_TEXT.AXIS_READ_ONLY }}</p>
    <div v-if="obvIsCustom" class="chart-settings-row chart-settings-obv-custom">
      <span>{{ CHART_SETTINGS_UI_TEXT.OBV_CUSTOM }}</span>
      <button type="button" class="link-btn" @click="resetSection('signals')">{{ CHART_SETTINGS_UI_TEXT.OBV_RESET }}</button>
    </div>
    <label class="chart-settings-row"><span>OBV: окно капа</span>
      <input type="number" class="form-control" :value="obv.volCapPeriod" @change="obvField('volCapPeriod', ($event.target as HTMLInputElement).value)"></label>
    <label class="chart-settings-row"><span>OBV: × капа</span>
      <input type="number" class="form-control" step="0.5" :value="obv.volCapMult" @change="obvField('volCapMult', ($event.target as HTMLInputElement).value)"></label>
    <label class="chart-settings-row"><span>OBV: окно MA</span>
      <input type="number" class="form-control" :value="obv.maLen" @change="obvField('maLen', ($event.target as HTMLInputElement).value)"></label>
    <label class="chart-settings-row"><span>OBV: × полос BB</span>
      <input type="number" class="form-control" step="0.25" :value="obv.bbMult" @change="obvField('bbMult', ($event.target as HTMLInputElement).value)"></label>

    <h5>{{ CHART_SETTINGS_UI_TEXT.SECTION_INDICATORS }}</h5>
    <label class="chart-settings-row"><span>Панель RS</span>
      <select class="form-control form-select" :value="settings.indicators.rsMode"
        @change="updateSection('indicators', { rsMode: ($event.target as HTMLSelectElement).value as 'mansfield' | 'classic' })">
        <option value="mansfield">Mansfield %</option>
        <option value="classic">Классический RS + SMA 50</option>
      </select>
    </label>

    <h5>{{ CHART_SETTINGS_UI_TEXT.SECTION_BACKTEST }}</h5>
    <label class="chart-settings-row"><span>Доходность кэша, %</span>
      <input type="number" class="form-control" step="0.5" min="0" max="30" :value="settings.backtest.cashYieldPct"
        @change="updateSection('backtest', { cashYieldPct: Number(($event.target as HTMLInputElement).value) || 0 })"></label>
  </section>
</template>
