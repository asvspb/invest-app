<script setup lang="ts">
import { computed } from "vue";
import {
  CHART_VP_UI_TEXT as T, DEFAULT_CHART_VP, type ChartVolumeProfileSettings,
} from "@shared/chart-settings-vp";
import type { VpMode } from "@shared/volume-profile-types";
import { useChartSettings } from "./useChartSettings";

const { settings, updateSection } = useChartSettings();
const vp = computed<ChartVolumeProfileSettings>(() => settings.value.volumeProfile ?? DEFAULT_CHART_VP);
function patch(part: Partial<ChartVolumeProfileSettings>): void {
  updateSection("volumeProfile", part);
}
const FALLBACK = "#888888";
function colorValue(value: string | null): string { return value ?? FALLBACK; }
function onNumber(key: keyof ChartVolumeProfileSettings, event: Event): void {
  const value = Number((event.target as HTMLInputElement).value);
  if (Number.isFinite(value)) patch({ [key]: value } as Partial<ChartVolumeProfileSettings>);
}
function onTick(value: string): void {
  const parsed = value.trim() === "" ? NaN : Number(value);
  patch({ tickSize: Number.isFinite(parsed) && parsed > 0 ? parsed : null });
}
const MODES: Array<{ value: VpMode; label: string }> = [
  { value: "vpvr", label: T.MODE_VPVR },
  { value: "frvp", label: T.MODE_FRVP },
  { value: "svp", label: T.MODE_SVP },
];
</script>

<template>
  <section class="chart-settings-section chart-settings-vp">
    <h5>{{ T.SECTION_TITLE }}</h5>
    <label class="chart-settings-row">
      <input type="checkbox" :checked="vp.enabled" data-testid="vp-enabled"
        @change="patch({ enabled: ($event.target as HTMLInputElement).checked })" />
      <span>{{ T.ENABLE }}</span>
    </label>

    <div class="chart-settings-tool">
      <label class="chart-settings-row"><span>{{ T.MODE }}</span>
        <select class="form-control form-select" :value="vp.mode" data-testid="vp-mode"
          @change="patch({ mode: ($event.target as HTMLSelectElement).value as VpMode })">
          <option v-for="m in MODES" :key="m.value" :value="m.value">{{ m.label }}</option>
        </select>
      </label>
      <label class="chart-settings-row"><span>{{ T.BINNING }}</span>
        <select class="form-control form-select" :value="vp.binningMode"
          @change="patch({ binningMode: ($event.target as HTMLSelectElement).value as ChartVolumeProfileSettings['binningMode'] })">
          <option value="rows">{{ T.BINNING_ROWS }}</option>
          <option value="ticks">{{ T.BINNING_TICKS }}</option>
        </select>
      </label>
      <label v-if="vp.binningMode === 'rows'" class="chart-settings-row"><span>{{ T.ROW_COUNT }} (8–200)</span>
        <input type="number" class="form-control chart-settings-width" min="8" max="200" step="1" :value="vp.rowCount"
          @change="onNumber('rowCount', $event)" />
      </label>
      <label v-else class="chart-settings-row"><span>{{ T.TICK_SIZE }}</span>
        <input type="number" class="form-control chart-settings-width" min="0" step="any" :value="vp.tickSize ?? ''"
          @change="onTick(($event.target as HTMLInputElement).value)" />
      </label>
      <label class="chart-settings-row"><span>{{ T.DISTRIBUTION }}</span>
        <select class="form-control form-select" :value="vp.distribution"
          @change="patch({ distribution: ($event.target as HTMLSelectElement).value as ChartVolumeProfileSettings['distribution'] })">
          <option value="uniform">{{ T.DIST_UNIFORM }}</option>
          <option value="triangular">{{ T.DIST_TRIANGULAR }}</option>
        </select>
      </label>
      <label class="chart-settings-row"><span>{{ T.DISPLAY_MODE }}</span>
        <select class="form-control form-select" :value="vp.displayMode"
          @change="patch({ displayMode: ($event.target as HTMLSelectElement).value as ChartVolumeProfileSettings['displayMode'] })">
          <option value="upDown">{{ T.DISPLAY_UPDOWN }}</option>
          <option value="total">{{ T.DISPLAY_TOTAL }}</option>
          <option value="delta">{{ T.DISPLAY_DELTA }}</option>
        </select>
      </label>
      <label class="chart-settings-row"><span>{{ T.DELTA_MODE }}</span>
        <select class="form-control form-select" :value="vp.deltaMode"
          @change="patch({ deltaMode: ($event.target as HTMLSelectElement).value as ChartVolumeProfileSettings['deltaMode'] })">
          <option value="polarity">{{ T.DELTA_POLARITY }}</option>
          <option value="clv">{{ T.DELTA_CLV }}</option>
        </select>
      </label>
      <label class="chart-settings-row"><span>{{ T.VA_PCT }} (50–95)</span>
        <input type="number" class="form-control chart-settings-width" min="50" max="95" step="1" :value="vp.valueAreaPct"
          @change="onNumber('valueAreaPct', $event)" />
      </label>
      <label class="chart-settings-row"><span>{{ T.WIDTH_PCT }} (10–50)</span>
        <input type="number" class="form-control chart-settings-width" min="10" max="50" step="1" :value="vp.widthPct"
          @change="onNumber('widthPct', $event)" />
      </label>
      <label class="chart-settings-row"><span>{{ T.OPACITY }} (0.15–0.85)</span>
        <input type="number" class="form-control chart-settings-width" min="0.15" max="0.85" step="0.05" :value="vp.opacity"
          @change="onNumber('opacity', $event)" />
      </label>
      <label class="chart-settings-row"><span>{{ T.PLACEMENT }}</span>
        <select class="form-control form-select" :value="vp.placement"
          @change="patch({ placement: ($event.target as HTMLSelectElement).value as ChartVolumeProfileSettings['placement'] })">
          <option value="right">{{ T.PLACEMENT_RIGHT }}</option>
          <option value="left">{{ T.PLACEMENT_LEFT }}</option>
        </select>
      </label>
      <label class="chart-settings-row"><span>{{ T.SHOW_POC }}</span>
        <input type="checkbox" :checked="vp.showPoc" @change="patch({ showPoc: ($event.target as HTMLInputElement).checked })" />
      </label>
      <label class="chart-settings-row"><span>{{ T.SHOW_VA_LINES }}</span>
        <input type="checkbox" :checked="vp.showValueAreaLines"
          @change="patch({ showValueAreaLines: ($event.target as HTMLInputElement).checked })" />
      </label>
      <label class="chart-settings-row"><span>{{ T.SHOW_AXIS }}</span>
        <input type="checkbox" :checked="vp.showAxisLabels"
          @change="patch({ showAxisLabels: ($event.target as HTMLInputElement).checked })" />
      </label>
    </div>

    <div class="chart-settings-tool">
      <strong>{{ T.METRICS }}</strong>
      <label class="chart-settings-row"><span>{{ T.COLOR_UP }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(vp.upColor)" @input="patch({ upColor: ($event.target as HTMLInputElement).value })" />
        <button type="button" class="link-btn" @click="patch({ upColor: null })">{{ T.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ T.COLOR_DOWN }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(vp.downColor)" @input="patch({ downColor: ($event.target as HTMLInputElement).value })" />
        <button type="button" class="link-btn" @click="patch({ downColor: null })">{{ T.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ T.COLOR_POC }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(vp.pocColor)" @input="patch({ pocColor: ($event.target as HTMLInputElement).value })" />
        <button type="button" class="link-btn" @click="patch({ pocColor: null })">{{ T.COLOR_AUTO }}</button>
      </label>
      <label class="chart-settings-row"><span>{{ T.COLOR_VA }}</span>
        <input type="color" class="chart-settings-color" :value="colorValue(vp.vaColor)" @input="patch({ vaColor: ($event.target as HTMLInputElement).value })" />
        <button type="button" class="link-btn" @click="patch({ vaColor: null })">{{ T.COLOR_AUTO }}</button>
      </label>
    </div>
    <p class="field-hint" role="note">{{ T.DISCLAIMER }}</p>
  </section>
</template>
