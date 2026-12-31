<script setup lang="ts">
import { computed, ref } from "vue";
import { useGliPanel } from "./useGliPanel";
import GliContoursCard from "./GliContoursCard.vue";
import GliHorizonCard from "./GliHorizonCard.vue";
import { formatGliHorizonLabel, formatProbPct } from "../../shared/gli-view-model";
import { GLI_DISCLAIMER_RU } from "../../shared/gli-types";

const gli = useGliPanel();
const LOCAL_TEXT = {
  title: "Мониторинг золота GLI (XAU/USD)",
  refresh: "Обновить",
  snapshot: "Зафиксировать в Книгу",
  snapshotBusy: "Фиксация…",
  notSynced: "Винтажи FRED/CFTC не синхронизированы: часть факторов недоступна, статусы консервативны.",
  groupLabel: "Горизонт прогноза",
  loading: "Загрузка…",
} as const;

const horizon = gli.horizon;
const selectHorizon = (h: typeof horizon.value): void => { horizon.value = h; };
const activeHorizon = computed(() => (gli.data.value ? gli.data.value.horizons[horizon.value] : null));
const noteClass = computed(() => gli.snapshotNote.value?.kind === "ok" ? "gli-note-ok"
  : gli.snapshotNote.value?.kind === "info" ? "gli-note-info" : "gli-note-err");

async function onRefresh(): Promise<void> { await gli.load(true); }
async function onSnapshot(): Promise<void> { await gli.captureSnapshot(); }
const busyRef = ref(false);
void busyRef;
</script>

<template>
  <div class="gli-panel">
    <div class="gli-panel-head">
      <h3 class="gli-panel-title">{{ LOCAL_TEXT.title }}</h3>
      <div class="gli-panel-actions">
        <button type="button" class="gli-btn" :disabled="gli.loading.value" @click="onRefresh">{{ LOCAL_TEXT.refresh }}</button>
        <button type="button" class="gli-btn" :disabled="gli.snapshotBusy.value" @click="onSnapshot">
          {{ gli.snapshotBusy.value ? LOCAL_TEXT.snapshotBusy : LOCAL_TEXT.snapshot }}
        </button>
      </div>
    </div>
    <div v-if="gli.data.value && !gli.data.value.datasetSummary.vintagesSynced" class="gli-banner-info">
      {{ LOCAL_TEXT.notSynced }}
    </div>
    <div v-if="gli.error.value" class="gli-note-err">{{ gli.error.value }}</div>
    <div v-if="gli.snapshotNote.value" :class="noteClass">{{ gli.snapshotNote.value.text }}</div>
    <div v-if="gli.loading.value" class="gli-loading">{{ LOCAL_TEXT.loading }}</div>
    <template v-if="gli.data.value">
      <div class="data-seg-group" role="tablist" :aria-label="LOCAL_TEXT.groupLabel">
        <button v-for="h in gli.horizons" :key="h" type="button" role="tab" class="data-seg-btn"
          :class="{ 'data-seg-active': horizon === h }" :aria-selected="horizon === h"
          @click="selectHorizon(h)">{{ formatGliHorizonLabel(h) }}</button>
      </div>
      <GliContoursCard :payload="gli.data.value" />
      <GliHorizonCard v-if="activeHorizon" :horizon="activeHorizon" :book-audit="gli.bookAudit.value" />
      <div class="gli-disclaimer">P(>0) {{ formatProbPct(gli.data.value.horizons[horizon].probUp) }} · {{ GLI_DISCLAIMER_RU }}</div>
    </template>
  </div>
</template>
