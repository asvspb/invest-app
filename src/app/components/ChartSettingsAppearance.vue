<script setup lang="ts">
import { CHART_PALETTE_PRESETS, CHART_SETTINGS_UI_TEXT, type ChartMaStyleSettings } from "@shared/chart-settings-types";
import { useChartSettings } from "./useChartSettings";

const { settings, updateSection } = useChartSettings();
const candles = settings.value.candles;
const MA_KEYS = ["ema20", "sma50", "sma200"] as const;
const MA_LABELS: Record<string, string> = { ema20: "EMA 20", sma50: "SMA 50", sma200: "SMA 200" };
const LINE_WIDTHS: Array<1 | 2 | 3 | 4> = [1, 2, 3, 4];

function setColor(key: "upColor" | "downColor" | "wickUpColor" | "wickDownColor", value: string | null): void {
  updateSection("candles", { [key]: value });
}
function setMa(key: "ema20" | "sma50" | "sma200", patch: Partial<ChartMaStyleSettings>): void {
  updateSection("ma", { [key]: { ...settings.value.ma[key], ...patch } });
}
</script>

<template>
  <section class="chart-settings-section">
    <h5>{{ CHART_SETTINGS_UI_TEXT.SECTION_CANDLES }}</h5>
    <label class="chart-settings-row">
      <span>Палитра</span>
      <select class="form-control form-select" :value="settings.candles.palette"
        @change="updateSection('candles', { palette: ($event.target as HTMLSelectElement).value as typeof settings.candles.palette })">
        <option v-for="preset in CHART_PALETTE_PRESETS" :key="preset.value" :value="preset.value">{{ preset.labelRu }}</option>
      </select>
    </label>
    <label class="chart-settings-row">
      <span>Рост</span>
      <input type="color" class="chart-settings-color" :value="settings.candles.upColor ?? '#26a69a'"
        @input="setColor('upColor', ($event.target as HTMLInputElement).value)">
      <button type="button" class="link-btn" @click="setColor('upColor', null)">{{ CHART_SETTINGS_UI_TEXT.COLOR_AUTO }}</button>
    </label>
    <label class="chart-settings-row">
      <span>Падение</span>
      <input type="color" class="chart-settings-color" :value="settings.candles.downColor ?? '#ef5350'"
        @input="setColor('downColor', ($event.target as HTMLInputElement).value)">
      <button type="button" class="link-btn" @click="setColor('downColor', null)">{{ CHART_SETTINGS_UI_TEXT.COLOR_AUTO }}</button>
    </label>
    <label class="chart-settings-row">
      <span>Тень / граница</span>
      <input type="checkbox" :checked="settings.candles.wickVisible"
        @change="updateSection('candles', { wickVisible: ($event.target as HTMLInputElement).checked })">
      <input type="checkbox" :checked="settings.candles.borderVisible"
        @change="updateSection('candles', { borderVisible: ($event.target as HTMLInputElement).checked })">
    </label>

    <h5>{{ CHART_SETTINGS_UI_TEXT.SECTION_MA }}</h5>
    <div v-for="key in MA_KEYS" :key="key" class="chart-settings-row">
      <span>{{ MA_LABELS[key] }}</span>
      <input type="color" class="chart-settings-color" :value="settings.ma[key].color ?? '#888888'"
        @input="setMa(key, { color: ($event.target as HTMLInputElement).value })">
      <button type="button" class="link-btn" @click="setMa(key, { color: null })">{{ CHART_SETTINGS_UI_TEXT.COLOR_AUTO }}</button>
      <select class="form-control form-select chart-settings-width" :value="settings.ma[key].lineWidth"
        @change="setMa(key, { lineWidth: Number(($event.target as HTMLSelectElement).value) as 1 | 2 | 3 | 4 })">
        <option v-for="w in LINE_WIDTHS" :key="w" :value="w">{{ w }} px</option>
      </select>
    </div>
  </section>
</template>
