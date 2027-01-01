<script setup lang="ts">
import { computed } from "vue";
import type { RmliMarketForecast, RmliTxMarketId } from "../../shared/rmli-model-types";
import { RMLI_MARKETS, type RmliHorizonDays } from "../../shared/rmli-types";
import {
  bipolarPosition, blockTiles, formatHorizonLabel, RMLI_UI_TEXT,
} from "../../shared/rmli-view-model";
import { useRmliPanel } from "./useRmliPanel";
import RmliMarketCard from "./RmliMarketCard.vue";
import RmliKsExpectCard from "./RmliKsExpectCard.vue";

const DIAGNOSTIC_MARKET: RmliTxMarketId = "export_vs_domestic";

const panel = useRmliPanel();

const macroState = computed(() => panel.data.value?.macroState ?? null);
const scorePosition = computed(() => bipolarPosition(macroState.value?.rmliScore ?? null));
const tiles = computed(() => (macroState.value ? blockTiles(macroState.value) : []));
const coverage = computed(() => (macroState.value
  ? RMLI_UI_TEXT.coverageFormat(
    macroState.value.activeFactors, macroState.value.totalFactors,
    macroState.value.activeBlocks, macroState.value.totalBlocks,
  )
  : ""));
const marketCards = computed<RmliMarketForecast[]>(() =>
  (panel.data.value?.horizons[panel.horizon.value] ?? [])
    .filter((f) => RMLI_MARKETS.includes(f.market as never)));
const diagnosticCard = computed<RmliMarketForecast | null>(() =>
  (panel.data.value?.horizons[panel.horizon.value] ?? [])
    .find((f) => f.market === DIAGNOSTIC_MARKET) ?? null);

function setHorizon(h: RmliHorizonDays): void { panel.horizon.value = h; }
</script>

<template>
  <section class="rmli-panel" aria-label="Прогноз RMLI">
    <div class="rmli-toolbar">
      <div class="data-seg-group" role="tablist" :aria-label="RMLI_UI_TEXT.panelTitle">
        <button v-for="h in panel.horizons" :key="h" type="button" role="tab" class="data-seg-btn"
          :class="{ 'data-seg-active': panel.horizon.value === h }"
          :aria-selected="panel.horizon.value === h" @click="setHorizon(h)">
          {{ formatHorizonLabel(h) }}
        </button>
      </div>
      <div class="rmli-toolbar__meta">
        <span v-if="panel.data.value" class="rmli-toolbar__asof">{{ RMLI_UI_TEXT.asOfLabel }}: {{ panel.data.value.asOf }}</span>
        <button type="button" class="rmli-btn" :disabled="panel.loading.value" @click="panel.loadForecast(true)">
          {{ RMLI_UI_TEXT.refresh }}
        </button>
        <button type="button" class="rmli-btn rmli-btn--primary" :disabled="panel.snapshotBusy.value" @click="panel.captureSnapshot()">
          {{ RMLI_UI_TEXT.capture }}
        </button>
      </div>
    </div>

    <p v-if="panel.snapshotNote.value" :class="['rmli-note', `rmli-note--${panel.snapshotNote.value.kind}`]">
      {{ panel.snapshotNote.value.text }}
    </p>
    <p v-if="panel.loading.value" class="rmli-note rmli-note--info">{{ RMLI_UI_TEXT.loading }}</p>
    <p v-else-if="panel.error.value" class="rmli-note rmli-note--err">
      {{ panel.error.value }}
      <button type="button" class="rmli-btn" @click="panel.loadForecast(true)">{{ RMLI_UI_TEXT.repeat }}</button>
    </p>

    <p v-if="panel.data.value && !panel.data.value.datasetSummary.vintageSeeded" class="rmli-banner">
      {{ RMLI_UI_TEXT.vintageBanner }}
    </p>

    <template v-if="panel.data.value && macroState">
      <div class="rmli-level1">
        <h3 class="rmli-title">{{ RMLI_UI_TEXT.level1Title }}</h3>
        <div class="rmli-score">
          <span class="rmli-score__value">{{ macroState.rmliScore === null ? "—" : macroState.rmliScore }}</span>
          <div class="rmli-scale">
            <div v-if="scorePosition !== null" class="rmli-scale__marker" :style="{ left: scorePosition + '%' }"></div>
            <span class="rmli-scale__zero"></span>
          </div>
          <span class="rmli-scale__caption">−100 … +100</span>
        </div>
        <span class="rmli-coverage">{{ coverage }}</span>
        <div class="rmli-tiles">
          <div v-for="tile in tiles" :key="tile.id" class="rmli-tile">
            <span class="rmli-tile__label">{{ tile.id }} · {{ tile.label }}</span>
            <span class="rmli-tile__z">{{ tile.z === null ? "—" : tile.z.toFixed(2) }}</span>
          </div>
        </div>
      </div>

      <RmliKsExpectCard :tiles="tiles" />

      <div class="rmli-level2">
        <h3 class="rmli-title">{{ RMLI_UI_TEXT.level2Title }}</h3>
        <div class="rmli-grid">
          <RmliMarketCard v-for="f in marketCards" :key="f.market" :forecast="f" />
        </div>
        <template v-if="diagnosticCard">
          <h4 class="rmli-title rmli-title--sub">{{ RMLI_UI_TEXT.diagnosticTitle }}</h4>
          <div class="rmli-grid">
            <RmliMarketCard :forecast="diagnosticCard" diagnostic />
          </div>
        </template>
      </div>

      <p class="rmli-disclaimer">{{ RMLI_UI_TEXT.disclaimer }}</p>
    </template>
  </section>
</template>
