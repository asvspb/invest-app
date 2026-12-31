<script setup lang="ts">
import { computed } from "vue";
import { activateTab } from "../../ui/tabs";
import {
  describeGliContourAlignment, formatExcessPct, GLI_CHART_BADGE_TEXT,
} from "../../shared/gli-view-model";
import { useChartGliContext } from "./useChartGliContext";

// Монтируется только при активном xauusd и открытой панели «Сигналы».
const props = defineProps<{ open: boolean }>();
const { data, loading, error } = useChartGliContext(() => props.open);

const ensemble = computed(() => data.value?.ensemble ?? null);
const alignment = computed(() => data.value ? describeGliContourAlignment(data.value.contours) : null);
const modeLabel = computed(() => {
  const a = alignment.value;
  return a === null ? "" : GLI_CHART_BADGE_TEXT.mode[a.kind] ?? a.kind;
});
const median20 = computed(() => {
  const h = data.value?.horizons[20];
  return h !== undefined && h.pointLog !== null ? formatExcessPct(h.pointLog) : "—";
});
function openGli(): void { activateTab("gli"); }
</script>

<template>
  <div class="tv-sig-gli" role="note">
    <div class="tv-sig-gli-head">
      <strong>{{ GLI_CHART_BADGE_TEXT.title }}</strong>
      <button type="button" class="tv-sig-gli-open" @click="openGli">{{ GLI_CHART_BADGE_TEXT.open }}</button>
    </div>
    <div v-if="loading && !ensemble" class="tv-sig-gli-line">{{ GLI_CHART_BADGE_TEXT.loading }}</div>
    <div v-else-if="error && !ensemble" class="tv-sig-gli-line">{{ GLI_CHART_BADGE_TEXT.unavailable }}</div>
    <template v-else-if="ensemble">
      <div class="tv-sig-gli-line">
        {{ GLI_CHART_BADGE_TEXT.scoreLabel }}: <strong>{{ ensemble.gliScore === null ? "—" : ensemble.gliScore }}</strong> · {{ ensemble.zoneLabelRu }}
      </div>
      <div class="tv-sig-gli-line">{{ modeLabel }}</div>
      <div class="tv-sig-gli-line">{{ GLI_CHART_BADGE_TEXT.median20 }}: {{ median20 }}</div>
    </template>
  </div>
</template>
