<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { activateTab } from "../../ui/tabs";
import { showToast } from "../../ui/toast";
import { useSandboxStore } from "../sandbox-store";
import type { ScreenerItem } from "@shared/screener-types";
import BpifFilterBar from "./BpifFilterBar.vue";
import BpifHistoryCard from "./BpifHistoryCard.vue";
import BpifMonitorTable from "./BpifMonitorTable.vue";
import ScreenerRotationCard from "./ScreenerRotationCard.vue";
import ScreenerScoreDrawer from "./ScreenerScoreDrawer.vue";
import ScreenerTable from "./ScreenerTable.vue";
import { BOND_SCREENER_GROUPS, SCREENER_GROUPS, useScreener } from "./useScreener";

const {
  activeGroup,
  strategyMode,
  taxMode,
  netScenarios,
  horizonYears,
  showRejected,
  bpifCategory,
  bpifAnomaliesOnly,
  bpifVisibleItems,
  loading,
  errorText,
  data,
  summaryCounts,
  visibleItems,
  selectedItem,
  sortKey,
  sortDir,
  setSort,
  setGroup,
  setHorizon,
  setStrategyMode,
  setTaxMode,
  refreshAll,
  openDetails,
  closeDetails,
} = useScreener();

const { draft: sandboxDraft, secidSet, addTicker, removeTicker, setPortfolioMode } = useSandboxStore();
const sandboxSecids = computed(() => sandboxDraft.value.rows.map((r) => r.secid));

const bpifHistorySecid = ref<string | null>(null);
const bpifHistoryItem = computed<ScreenerItem | null>(() => {
  if (bpifHistorySecid.value === null || activeGroup.value !== "funds") return null;
  return data.value?.items.find((item) => item.secid === bpifHistorySecid.value) ?? null;
});
function selectBpifHistory(item: ScreenerItem): void {
  bpifHistorySecid.value = item.secid;
}
watch(activeGroup, () => { bpifHistorySecid.value = null; });
watch(bpifVisibleItems, (items) => {
  if (bpifHistorySecid.value !== null && !items.some((item) => item.secid === bpifHistorySecid.value)) {
    bpifHistorySecid.value = null;
  }
});

function onRemoveSandbox(item: ScreenerItem): void {
  removeTicker(item.secid);
  showToast(`${item.secid} убран из конструктора`, "info");
}

function onAddSandbox(item: ScreenerItem): void {
  const res = addTicker(item.secid);
  if (res === "limit") {
    showToast("Достигнут лимит конструктора (максимум 25 бумаг)", "error");
    return;
  }
  showToast(
    res === "added" ? `${item.secid} добавлен в конструктор` : `${item.secid} уже в конструкторе`,
    res === "added" ? "success" : "info",
  );
}

function openSandboxTab(): void {
  closeDetails();
  setPortfolioMode("sandbox");
  activateTab("portfolio");
}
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
        <div v-if="sandboxSecids.length > 0" class="scr-sandbox-bar">
          <span>В конструкторе: <strong>{{ sandboxSecids.length }}</strong> бум.</span>
          <button type="button" class="btn btn-secondary btn-sm" @click="openSandboxTab">Открыть расчёт</button>
        </div>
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

      <div v-if="BOND_SCREENER_GROUPS.has(activeGroup)" class="adv-presets" role="group" aria-label="Стратегия отбора">
        <button type="button" class="adv-preset" :class="{ 'adv-preset-active': strategyMode === 'active' }"
          aria-pressed="strategyMode === 'active'" @click="setStrategyMode('active')">
          Активная
        </button>
        <button type="button" class="adv-preset" :class="{ 'adv-preset-active': strategyMode === 'htm' }"
          aria-pressed="strategyMode === 'htm'" title="Держу до погашения: вход по спреду и свежести котировки, без гейта оборота"
          @click="setStrategyMode('htm')">
          До погашения (HtM)
        </button>
      </div>

      <div v-if="BOND_SCREENER_GROUPS.has(activeGroup)" class="adv-presets" role="group" aria-label="Налоговый режим">
        <button type="button" class="adv-preset" :class="{ 'adv-preset-active': taxMode === 'standard' }"
          :aria-pressed="taxMode === 'standard'" @click="setTaxMode('standard')">Стандарт</button>
        <button type="button" class="adv-preset" :class="{ 'adv-preset-active': taxMode === 'ldv' }"
          :aria-pressed="taxMode === 'ldv'" @click="setTaxMode('ldv')">ЛДВ</button>
        <button type="button" class="adv-preset" :class="{ 'adv-preset-active': taxMode === 'iis3' }"
          :aria-pressed="taxMode === 'iis3'" @click="setTaxMode('iis3')">ИИС-3</button>
      </div>

      <label v-if="activeGroup === 'ofz' || activeGroup === 'gold'" class="scr-horizon">
        <span>Горизонт H (лет):</span>
        <input type="number" class="form-control scr-horizon-input" min="1" max="15"
          :value="horizonYears" @change="setHorizon(Number(($event.target as HTMLInputElement).value))">
      </label>

      <label v-if="activeGroup !== 'funds'" class="form-check">
        <input v-model="showRejected" type="checkbox" class="form-check-input">
        <span class="form-check-label">
          Показать отсеянные (REJECT: {{ summaryCounts.rejected }})
        </span>
      </label>
    </div>

    <BpifFilterBar v-if="activeGroup === 'funds' && data" :items="data.items"
      :benchmarks="data.bpifBenchmarks"
      v-model:category="bpifCategory" v-model:anomalies-only="bpifAnomaliesOnly" />

    <BpifHistoryCard v-if="bpifHistoryItem" :item="bpifHistoryItem" @close="bpifHistorySecid = null" />

    <div v-if="data && activeGroup !== 'funds'" class="scr-summary-bar">
      <span>Надёжных: <strong>{{ summaryCounts.gradeA + summaryCounts.gradeB + summaryCounts.gradeC }}</strong></span>
      <span>Грейд A: <strong>{{ summaryCounts.gradeA }}</strong></span>
      <span>Грейд B: <strong>{{ summaryCounts.gradeB }}</strong></span>
      <span>Грейд C: <strong>{{ summaryCounts.gradeC }}</strong></span>
      <span>Отсеяно слабых: <strong>{{ summaryCounts.rejected }}</strong></span>
    </div>

    <p v-if="errorText" class="form-error" role="alert">{{ errorText }}</p>

    <ScreenerRotationCard v-if="activeGroup === 'indices' && data?.rotationSignals" :signals="data.rotationSignals" :valuation="data.valuationContext" />

    <section class="data-section">
      <BpifMonitorTable v-if="activeGroup === 'funds'" :items="bpifVisibleItems"
        :category="bpifCategory" :benchmarks="data?.bpifBenchmarks"
        :selected-secid="bpifHistorySecid"
        @inspect="openDetails" @select="selectBpifHistory" />
      <ScreenerTable v-else :items="visibleItems" :group="activeGroup" :sandbox-secids="sandboxSecids"
        :selected-secid="selectedItem?.secid ?? null"
        :net-scenarios="netScenarios" :tax-mode="taxMode"
        :sort-key="sortKey" :sort-dir="sortDir"
        @inspect="openDetails" @add-sandbox="onAddSandbox" @remove-sandbox="onRemoveSandbox" @sort="setSort" />
    </section>

    <ScreenerScoreDrawer :item="selectedItem"
      :in-sandbox="selectedItem !== null && secidSet.has(selectedItem.secid)"
      @close="closeDetails" @add-sandbox="onAddSandbox" @open-sandbox="openSandboxTab" />
  </div>
</template>
