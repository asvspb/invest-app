<script setup lang="ts">
import { CHART_SETTINGS_UI_TEXT, CHART_DISPLAY_UI_TEXT, type ChartLineDash } from "@shared/chart-settings-display";
import { useChartSettings } from "./useChartSettings";

const { settings, updateSection } = useChartSettings();
const DASHES: Array<{ value: ChartLineDash; label: string }> = [
  { value: "solid", label: CHART_DISPLAY_UI_TEXT.DASH_SOLID },
  { value: "dashed", label: CHART_DISPLAY_UI_TEXT.DASH_DASHED },
  { value: "dotted", label: CHART_DISPLAY_UI_TEXT.DASH_DOTTED },
];
const WIDTHS: Array<1 | 2 | 3 | 4> = [1, 2, 3, 4];

function setSupertrend(part: Record<string, unknown>): void {
  updateSection("display", { supertrend: { ...settings.value.display?.supertrend, ...part } });
}
function setDonchian(part: Record<string, unknown>): void {
  updateSection("display", { donchian: { ...settings.value.display?.donchian, ...part } });
}
function setBb(part: Record<string, unknown>): void {
  updateSection("display", { bb: { ...settings.value.display?.bb, ...part } });
}
function setVolume(part: Record<string, unknown>): void {
  updateSection("display", { volume: { ...settings.value.display?.volume, ...part } });
}
function setObv(part: Record<string, unknown>): void {
  updateSection("display", { obv: { ...settings.value.display?.obv, ...part } });
}
function setRsi(part: Record<string, unknown>): void {
  updateSection("display", { rsi: { ...settings.value.display?.rsi, ...part } });
}
function setRs(part: Record<string, unknown>): void {
  updateSection("display", { rs: { ...settings.value.display?.rs, ...part } });
}
function setRvwap(part: Record<string, unknown>): void {
  updateSection("display", { rvwap: { ...settings.value.display?.rvwap, ...part } });
}

const FALLBACK = "#888888";
function colorValue(value: string | null | undefined): string {
  return value ?? FALLBACK;
}
function onColor(set: (part: Record<string, unknown>) => void, key: string, event: Event): void {
  set({ [key]: (event.target as HTMLInputElement).value });
}
function onAuto(set: (part: Record<string, unknown>) => void, key: string): void {
  set({ [key]: null });
}
function onWidth(set: (part: Record<string, unknown>) => void, event: Event): void {
  set({ lineWidth: Number((event.target as HTMLSelectElement).value) });
}
function onDash(set: (part: Record<string, unknown>) => void, event: Event): void {
  set({ lineStyle: (event.target as HTMLSelectElement).value as ChartLineDash });
}
</script>

<template>
  <section class="chart-settings-section">
    <h5>{{ CHART_DISPLAY_UI_TEXT.SECTION_OVERLAYS }}</h5>

    <div class="chart-settings-tool">
      <strong>{{ CHART_DISPLAY_UI_TEXT.ST_LABEL }}</strong>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.BULL_COLOR }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(settings.display?.supertrend.bullColor)"
          @input="onColor(setSupertrend, 'bullColor', $event)">
        <button type="button" class="link-btn" @click="onAuto(setSupertrend, 'bullColor')">{{ CHART_DISPLAY_UI_TEXT.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.BEAR_COLOR }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(settings.display?.supertrend.bearColor)"
          @input="onColor(setSupertrend, 'bearColor', $event)">
        <button type="button" class="link-btn" @click="onAuto(setSupertrend, 'bearColor')">{{ CHART_DISPLAY_UI_TEXT.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.WIDTH_LABEL }}</span>
        <select class="form-control form-select chart-settings-width" :value="settings.display?.supertrend.lineWidth ?? 2"
          @change="onWidth(setSupertrend, $event)"><option v-for="w in WIDTHS" :key="w" :value="w">{{ w }} px</option></select>
      </label>
    </div>

    <div class="chart-settings-tool">
      <strong>{{ CHART_DISPLAY_UI_TEXT.DC_LABEL }}</strong>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.ENTRY_COLOR }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(settings.display?.donchian.entryColor)"
          @input="onColor(setDonchian, 'entryColor', $event)">
        <button type="button" class="link-btn" @click="onAuto(setDonchian, 'entryColor')">{{ CHART_DISPLAY_UI_TEXT.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.EXIT_COLOR }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(settings.display?.donchian.exitColor)"
          @input="onColor(setDonchian, 'exitColor', $event)">
        <button type="button" class="link-btn" @click="onAuto(setDonchian, 'exitColor')">{{ CHART_DISPLAY_UI_TEXT.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.STYLE_LABEL }} (выход)</span>
        <select class="form-control form-select chart-settings-width" :value="settings.display?.donchian.exitLineStyle ?? 'dashed'"
          @change="onDash(setDonchian, $event)"><option v-for="d in DASHES" :key="d.value" :value="d.value">{{ d.label }}</option></select>
      </label>
    </div>

    <div class="chart-settings-tool">
      <strong>{{ CHART_DISPLAY_UI_TEXT.BB_LABEL }}</strong>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.LINE_COLOR }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(settings.display?.bb.lineColor)"
          @input="onColor(setBb, 'lineColor', $event)">
        <button type="button" class="link-btn" @click="onAuto(setBb, 'lineColor')">{{ CHART_DISPLAY_UI_TEXT.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.WIDTH_LABEL }}</span>
        <select class="form-control form-select chart-settings-width" :value="settings.display?.bb.lineWidth ?? 1"
          @change="onWidth(setBb, $event)"><option v-for="w in WIDTHS" :key="w" :value="w">{{ w }} px</option></select>
      </label>
    </div>

    <div class="chart-settings-tool">
      <strong>{{ CHART_DISPLAY_UI_TEXT.RVWAP_LABEL }}</strong>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.LINE_COLOR }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(settings.display?.rvwap.color)"
          @input="onColor(setRvwap, 'color', $event)">
        <button type="button" class="link-btn" @click="onAuto(setRvwap, 'color')">{{ CHART_DISPLAY_UI_TEXT.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.WIDTH_LABEL }}</span>
        <select class="form-control form-select chart-settings-width" :value="settings.display?.rvwap.lineWidth ?? 2"
          @change="onWidth(setRvwap, $event)"><option v-for="w in WIDTHS" :key="w" :value="w">{{ w }} px</option></select>
      </label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.SHOW_BAND_1 }}</span>
        <input type="checkbox" :checked="settings.display?.rvwap.showBand1 ?? true"
          @change="setRvwap({ showBand1: ($event.target as HTMLInputElement).checked })"></label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.SHOW_BAND_2 }}</span>
        <input type="checkbox" :checked="settings.display?.rvwap.showBand2 ?? true"
          @change="setRvwap({ showBand2: ($event.target as HTMLInputElement).checked })"></label>
    </div>

    <h5>{{ CHART_DISPLAY_UI_TEXT.SECTION_PANES }}</h5>
    <p class="field-hint">{{ CHART_DISPLAY_UI_TEXT.FROZEN_NOTE }}</p>

    <div class="chart-settings-tool">
      <strong>{{ CHART_DISPLAY_UI_TEXT.VOLUME_LABEL }}</strong>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.BULL_COLOR }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(settings.display?.volume.upColor)"
          @input="onColor(setVolume, 'upColor', $event)">
        <button type="button" class="link-btn" @click="onAuto(setVolume, 'upColor')">{{ CHART_DISPLAY_UI_TEXT.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.BEAR_COLOR }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(settings.display?.volume.downColor)"
          @input="onColor(setVolume, 'downColor', $event)">
        <button type="button" class="link-btn" @click="onAuto(setVolume, 'downColor')">{{ CHART_DISPLAY_UI_TEXT.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.VOLUME_MODE_LABEL }}</span>
        <select class="form-control form-select chart-settings-width" :value="settings.display?.volume.mode ?? 'volume'"
          data-testid="volume-display-mode" @change="setVolume({ mode: ($event.target as HTMLSelectElement).value })">
          <option value="volume">{{ CHART_DISPLAY_UI_TEXT.VOLUME_MODE_VOLUME }}</option>
          <option value="rvol">{{ CHART_DISPLAY_UI_TEXT.VOLUME_MODE_RVOL }}</option>
        </select>
      </label>
    </div>

    <div class="chart-settings-tool">
      <strong>{{ CHART_DISPLAY_UI_TEXT.OBV_LABEL }}</strong>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.LINE_COLOR }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(settings.display?.obv.lineColor)"
          @input="onColor(setObv, 'lineColor', $event)">
        <button type="button" class="link-btn" @click="onAuto(setObv, 'lineColor')">{{ CHART_DISPLAY_UI_TEXT.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.MA_COLOR }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(settings.display?.obv.maColor)"
          @input="onColor(setObv, 'maColor', $event)">
        <button type="button" class="link-btn" @click="onAuto(setObv, 'maColor')">{{ CHART_DISPLAY_UI_TEXT.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.SHOW_BANDS }}</span>
        <input type="checkbox" :checked="settings.display?.obv.showBands ?? true"
          @change="setObv({ showBands: ($event.target as HTMLInputElement).checked })"></label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.SHOW_ZONES }}</span>
        <input type="checkbox" :checked="settings.display?.obv.showZones ?? true"
          @change="setObv({ showZones: ($event.target as HTMLInputElement).checked })"></label>
    </div>

    <div class="chart-settings-tool">
      <strong>{{ CHART_DISPLAY_UI_TEXT.RSI_LABEL }}</strong>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.LINE_COLOR }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(settings.display?.rsi.lineColor)"
          @input="onColor(setRsi, 'lineColor', $event)">
        <button type="button" class="link-btn" @click="onAuto(setRsi, 'lineColor')">{{ CHART_DISPLAY_UI_TEXT.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.SIGNAL_COLOR }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(settings.display?.rsi.signalColor)"
          @input="onColor(setRsi, 'signalColor', $event)">
        <button type="button" class="link-btn" @click="onAuto(setRsi, 'signalColor')">{{ CHART_DISPLAY_UI_TEXT.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.SHOW_ZONES }} (70/50/30)</span>
        <input type="checkbox" :checked="settings.display?.rsi.showZones ?? true"
          @change="setRsi({ showZones: ($event.target as HTMLInputElement).checked })"></label>
    </div>

    <div class="chart-settings-tool">
      <strong>{{ CHART_DISPLAY_UI_TEXT.RS_LABEL }}</strong>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.POS_COLOR }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(settings.display?.rs.posColor)"
          @input="onColor(setRs, 'posColor', $event)">
        <button type="button" class="link-btn" @click="onAuto(setRs, 'posColor')">{{ CHART_DISPLAY_UI_TEXT.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.NEG_COLOR }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(settings.display?.rs.negColor)"
          @input="onColor(setRs, 'negColor', $event)">
        <button type="button" class="link-btn" @click="onAuto(setRs, 'negColor')">{{ CHART_DISPLAY_UI_TEXT.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ CHART_DISPLAY_UI_TEXT.SHOW_ZERO }}</span>
        <input type="checkbox" :checked="settings.display?.rs.showZeroLine ?? true"
          @change="setRs({ showZeroLine: ($event.target as HTMLInputElement).checked })"></label>
    </div>
  </section>
</template>
