<script setup lang="ts">
import { computed, onMounted } from "vue";
import { formatNumber } from "@shared/format";
import {
  GLI_RUB_BRIDGE_TEXT, GLI_UI_TEXT,
} from "../../shared/gli-view-model";
import { useGliRubBridge } from "./useGliRubBridge";

const props = defineProps<{ horizonDays: number }>();
const { bridge, loading, rmliBusy, error, loadBridge, refreshWithRmli } = useGliRubBridge();
onMounted(() => { void loadBridge(false); });

const horizon = computed(() =>
  bridge.value?.horizons.find((h) => h.horizonDays === props.horizonDays) ?? null);
const fxModeLabel = computed(() => {
  const h = horizon.value;
  return h === null ? "—" : GLI_RUB_BRIDGE_TEXT.fxMode[h.fxMode] ?? h.fxMode;
});
const showRmliButton = computed(() =>
  bridge.value !== null && bridge.value.rmliFxAvailable === false && props.horizonDays >= 20);

function fmtRub(value: number | null): string {
  return value === null || !Number.isFinite(value) ? GLI_RUB_BRIDGE_TEXT.noData : `${formatNumber(Math.round(value))} ₽/г`;
}
function fmtSignedPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return GLI_RUB_BRIDGE_TEXT.noData;
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toFixed(1)}%`;
}
async function onRmli(): Promise<void> { await refreshWithRmli(); }
</script>

<template>
  <section class="gli-card gli-rub-bridge">
    <h4 class="gli-card-title">{{ GLI_RUB_BRIDGE_TEXT.title }}</h4>
    <div v-if="loading && !bridge" class="gli-loading">{{ GLI_UI_TEXT.loading }}</div>
    <div v-else-if="error && !bridge" class="gli-note-err">{{ GLI_RUB_BRIDGE_TEXT.error }}</div>
    <template v-else-if="bridge">
      <div class="gli-bridge-spot">
        <span>{{ GLI_RUB_BRIDGE_TEXT.spotLabel }}: {{ fmtRub(bridge.spotRubBase) }}</span>
        <span>{{ GLI_RUB_BRIDGE_TEXT.spotXauLabel }}: {{ fmtRub(bridge.spotXauRubPerGram) }}</span>
        <span v-if="bridge.cbrGoldRubPerGram !== null">
          {{ GLI_RUB_BRIDGE_TEXT.spotCbrLabel }}: {{ fmtRub(bridge.cbrGoldRubPerGram) }}
        </span>
      </div>
      <template v-if="horizon">
        <div class="gli-bridge-grid">
          <span>{{ GLI_RUB_BRIDGE_TEXT.moveLabel }}: {{ fmtSignedPct(horizon.xauRubReturnPct) }}</span>
          <span>{{ GLI_RUB_BRIDGE_TEXT.projectedLabel }}: {{ fmtRub(horizon.projectedRubPerGram) }}</span>
          <span>{{ GLI_RUB_BRIDGE_TEXT.rangeLabel }}: {{ fmtRub(horizon.p10RubPerGram) }} … {{ fmtRub(horizon.p90RubPerGram) }}</span>
          <span>{{ GLI_RUB_BRIDGE_TEXT.fxModeLabel }}: {{ fxModeLabel }}</span>
        </div>
        <div class="gli-table-wrap">
          <table class="gli-table">
            <thead>
              <tr>
                <th>{{ GLI_RUB_BRIDGE_TEXT.hurdleColChannel }}</th>
                <th>{{ GLI_RUB_BRIDGE_TEXT.hurdleColBreakEven }}</th>
                <th>{{ GLI_RUB_BRIDGE_TEXT.hurdleColMargin }}</th>
                <th>{{ GLI_RUB_BRIDGE_TEXT.hurdleColStatus }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="h in horizon.hurdles" :key="h.id">
                <td>{{ h.name }}</td>
                <td>{{ h.breakEvenPct.toFixed(1) }}%</td>
                <td>{{ h.marginPct === null ? GLI_RUB_BRIDGE_TEXT.noData : fmtSignedPct(h.marginPct) }}</td>
                <td>{{ GLI_RUB_BRIDGE_TEXT.hurdleStatus[h.status] ?? h.status }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <button v-if="showRmliButton" type="button" class="gli-btn" :disabled="rmliBusy" @click="onRmli">
          {{ rmliBusy ? GLI_RUB_BRIDGE_TEXT.rmliBusy : GLI_RUB_BRIDGE_TEXT.rmliButton }}
        </button>
      </template>
      <p class="gli-disclaimer">{{ GLI_RUB_BRIDGE_TEXT.disclaimer }}</p>
    </template>
  </section>
</template>
