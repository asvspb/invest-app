<script setup lang="ts">
import ScreenerScoreDrawer from "./ScreenerScoreDrawer.vue";
import ScreenerTable from "./ScreenerTable.vue";
import { FUND_SUBFILTERS, SCREENER_GROUPS, useScreener } from "./useScreener";

const {
  activeGroup,
  horizonYears,
  showRejected,
  fundFilter,
  loading,
  errorText,
  data,
  visibleItems,
  selectedItem,
  setGroup,
  setHorizon,
  refreshAll,
  openDetails,
  closeDetails,
} = useScreener();
</script>

<template>
  <div class="data-workspace">
    <div class="data-header">
      <div>
        <h2 class="data-title">Мониторинг и рейтинг надёжности</h2>
        <p class="data-meta">
          Сито Knock-Out + скоринг 0–100 · данные MOEX ISS и ЦБ РФ
          <template v-if="data"> · КС ЦБ {{ data.keyRatePercent }} % · на {{ data.asOf }}</template>
          <span v-if="data?.stale" class="scr-stale-tag">устаревшие данные (кеш)</span>
        </p>
      </div>
      <div class="data-actions">
        <button type="button" class="btn btn-secondary btn-sm" :disabled="loading" @click="refreshAll">
          {{ loading ? "Загрузка…" : "Обновить" }}
        </button>
      </div>
    </div>

    <div class="scr-controls">
      <div class="adv-presets" role="tablist" aria-label="Классы инструментов">
        <button v-for="g in SCREENER_GROUPS" :key="g.id" type="button" role="tab"
          class="adv-preset" :class="{ 'adv-preset-active': activeGroup === g.id }"
          :aria-selected="activeGroup === g.id" @click="setGroup(g.id)">
          {{ g.label }}
        </button>
      </div>

      <label class="scr-horizon">
        <span>Горизонт H (лет):</span>
        <input type="number" class="form-control scr-horizon-input" min="1" max="15"
          :value="horizonYears" @change="setHorizon(Number(($event.target as HTMLInputElement).value))">
      </label>

      <label class="form-check">
        <input v-model="showRejected" type="checkbox" class="form-check-input">
        <span class="form-check-label">
          Показать отсеянные (REJECT: {{ data?.counts.rejected ?? 0 }})
        </span>
      </label>
    </div>

    <div v-if="activeGroup === 'funds'" class="adv-presets" role="group" aria-label="Категории фондов">
      <button v-for="f in FUND_SUBFILTERS" :key="f.id" type="button" class="adv-preset"
        :class="{ 'adv-preset-active': fundFilter === f.id }" @click="fundFilter = f.id">
        {{ f.label }}
      </button>
    </div>

    <div v-if="data" class="scr-summary-bar">
      <span>Надёжных: <strong>{{ data.counts.gradeA + data.counts.gradeB + data.counts.gradeC }}</strong></span>
      <span>Грейд A: <strong>{{ data.counts.gradeA }}</strong></span>
      <span>Грейд B: <strong>{{ data.counts.gradeB }}</strong></span>
      <span>Грейд C: <strong>{{ data.counts.gradeC }}</strong></span>
      <span>Отсеяно слабых: <strong>{{ data.counts.rejected }}</strong></span>
    </div>

    <p v-if="errorText" class="form-error" role="alert">{{ errorText }}</p>

    <section class="data-section">
      <ScreenerTable :items="visibleItems" :group="activeGroup" @inspect="openDetails" />
    </section>

    <ScreenerScoreDrawer :item="selectedItem" @close="closeDetails" />
  </div>
</template>
