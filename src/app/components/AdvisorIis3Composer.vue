<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { formatNumber } from "@shared/format";
import { formatFloaterFormulaRu } from "@shared/floater-benchmark";
import { IIS3_GOLD_ETF_ALTERNATIVES, type Iis3Leg } from "@shared/advisor-iis3-types";
import { IIS3_FLOATER_TEXT } from "./advisor-iis3-data";
import type { useAdvisorIis3 } from "./useAdvisorIis3";

const props = defineProps<{ api: ReturnType<typeof useAdvisorIis3> }>();
const {
  portfolios, activePortfolioId, candidates, searchItems, searchLoading, busySecid,
  activeEligibility, floaterNoteRu, addBond, addGold, replaceLeg, searchBonds,
  addPortfolio, removePortfolio, renamePortfolio, removeLeg, setLegAmount, equalizePortfolio,
} = props.api;

const UI_TEXT = { floaterBadge: "· флоатер", unsupportedFloaterBadge: "· не моделируется по КС" };
function floaterBadgeText(leg: Iis3Leg): string {
  return leg.floaterBenchmark != null && leg.floaterSpreadPp != null
    ? `· флоатер · ${formatFloaterFormulaRu(leg.floaterBenchmark, leg.floaterSpreadPp)}`
    : UI_TEXT.floaterBadge;
}
const query = ref("");
const selectedSecid = ref("");
const MAX_VISIBLE_CANDIDATES = 80;
watch(() => props.api.portfolios.value.map((p) => p.id).join("|"), () => {
  query.value = "";
  selectedSecid.value = "";
});
const activePortfolio = computed(() =>
  portfolios.value.find((p) => p.id === activePortfolioId.value) ?? portfolios.value[0] ?? null);
const legsSum = computed(() =>
  activePortfolio.value?.legs.reduce((sum, leg) => sum + leg.amountRub, 0) ?? 0);
const visibleCandidates = computed(() => candidates.value.slice(0, MAX_VISIBLE_CANDIDATES));

function kindLabel(kind: string): string {
  if (kind === "rub_bond") return "Рублёвая облигация";
  if (kind === "fx_bond") return "Валютная облигация";
  if (kind === "gold_etf") return "БПИФ золота";
  if (kind === "gold_spot") return "Золото спот";
  return "Валюта спот";
}
function yieldLabel(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(2)} %`;
}
function onSearch(): void {
  void searchBonds(query.value);
}
function onQueryKey(event: KeyboardEvent): void {
  if (event.key === "Enter") onSearch();
}
function onSelectAdd(): void {
  if (!activePortfolio.value || !selectedSecid.value) return;
  void addBond(activePortfolio.value.id, selectedSecid.value);
  selectedSecid.value = "";
}
function onAddSearch(secid: string): void {
  if (activePortfolio.value) void addBond(activePortfolio.value.id, secid);
}
function onGold(secid: string): void {
  if (activePortfolio.value) addGold(activePortfolio.value.id, secid);
}
function onAmount(legId: string, event: Event): void {
  const value = Number((event.target as HTMLInputElement).value);
  if (activePortfolio.value) setLegAmount(activePortfolio.value.id, legId, Number.isFinite(value) ? value : 0);
}
function onRename(event: Event): void {
  if (activePortfolio.value) renamePortfolio(activePortfolio.value.id, (event.target as HTMLInputElement).value);
}
function selectPortfolio(id: string): void {
  activePortfolioId.value = id;
}
</script>

<template>
  <div class="iis3-composer">
    <div class="iis3-chips" role="group" aria-label="Сравниваемые составы">
      <span v-for="p in portfolios" :key="p.id" class="iis3-chip"
        :class="{ 'iis3-chip-active': p.id === activePortfolioId }">
        <button type="button" class="iis3-chip-btn" :aria-pressed="p.id === activePortfolioId"
          @click="selectPortfolio(p.id)">{{ p.name }}</button>
        <button type="button" class="iis3-chip-x" :aria-label="'Удалить состав ' + p.name"
          @click.stop="removePortfolio(p.id)">×</button>
      </span>
      <button type="button" class="btn btn-secondary btn-sm" @click="addPortfolio()">+ Состав</button>
    </div>

    <template v-if="activePortfolio">
      <div class="iis3-composer-head">
        <input type="text" class="form-control iis3-rename" :value="activePortfolio.name" maxlength="80"
          aria-label="Название состава" @change="onRename" />
        <span class="iis3-sum" :class="{ 'iis3-sum-bad': Math.abs(legsSum - props.api.config.value.capitalRub) > 1 }">
          Распределено: {{ formatNumber(legsSum) }} ₽
        </span>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="activePortfolio.legs.length < 2"
          @click="equalizePortfolio(activePortfolio.id)">Поровну</button>
      </div>

      <div class="iis3-table-wrap">
        <table class="adv-table iis3-legs">
          <thead>
            <tr><th>Бумага</th><th>Тип</th><th>Сумма, ₽</th><th></th></tr>
          </thead>
          <tbody>
            <tr v-for="leg in activePortfolio.legs" :key="leg.id">
              <td><strong>{{ leg.name }}</strong><br><small class="iis3-hint">{{ leg.id }}</small></td>
              <td>
                {{ kindLabel(leg.kind) }}
                <span v-if="leg.couponModel === 'floating'">{{ floaterBadgeText(leg) }}</span>
                <span v-else-if="leg.couponModel === 'floating_unsupported'" class="iis3-warn"
                  :title="IIS3_FLOATER_TEXT.unsupported">{{ UI_TEXT.unsupportedFloaterBadge }}</span>
              </td>
              <td><input type="number" class="form-control iis3-amount" min="0" step="100000"
                :value="Math.round(leg.amountRub)" @change="onAmount(leg.id, $event)" /></td>
              <td><button type="button" class="btn btn-secondary btn-sm" @click="removeLeg(activePortfolio.id, leg.id)">×</button></td>
            </tr>
            <tr v-if="activePortfolio.legs.length === 0">
              <td colspan="4" class="iis3-hint">Пока пусто — добавьте бумаги из скринера, поиска или золото.</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p v-if="floaterNoteRu" class="iis3-warn iis3-hint">{{ floaterNoteRu }}</p>

      <div v-if="activeEligibility && activeEligibility.errors.length > 0" class="iis3-issues">
        <p v-for="issue in activeEligibility.errors" :key="issue.legId + issue.code" class="iis3-error" role="alert">
          {{ issue.messageRu }}
          <button v-if="issue.suggestedReplacement" type="button" class="btn btn-primary btn-sm"
            @click="replaceLeg(activePortfolio.id, issue.legId)">
            Заменить на {{ issue.suggestedReplacement.secid }}
          </button>
        </p>
      </div>
      <div v-if="activeEligibility && activeEligibility.warnings.length > 0" class="iis3-issues">
        <p v-for="issue in activeEligibility.warnings" :key="issue.legId + issue.code" class="iis3-warn">
          {{ issue.messageRu }}
        </p>
      </div>

      <div class="iis3-add">
        <div class="iis3-add-row">
          <select v-model="selectedSecid" class="form-control iis3-select" aria-label="Бумага из скринера">
            <option value="">Выбрать из скринера ({{ visibleCandidates.length }})…</option>
            <option v-for="item in visibleCandidates" :key="item.secid" :value="item.secid">
              {{ item.shortName }} · {{ item.secid }} · {{ yieldLabel(item.yieldPercent) }}
            </option>
          </select>
          <button type="button" class="btn btn-primary btn-sm" :disabled="!selectedSecid || busySecid !== ''"
            @click="onSelectAdd">{{ selectedSecid !== "" && busySecid === selectedSecid ? "Загрузка…" : "Добавить" }}</button>
        </div>

        <div class="iis3-add-row">
          <input type="text" class="form-control" v-model="query" placeholder="Поиск MOEX (напр. НорНик1P11)…"
            aria-label="Поиск облигации по названию или тикеру" @keydown="onQueryKey" />
          <button type="button" class="btn btn-secondary btn-sm" :disabled="searchLoading" @click="onSearch">
            {{ searchLoading ? "Поиск…" : "Найти" }}
          </button>
        </div>
        <div v-if="searchItems.length > 0" class="iis3-search-list">
          <button v-for="item in searchItems" :key="item.secid" type="button" class="iis3-search-item"
            :disabled="busySecid !== ''" @click="onAddSearch(item.secid)">
            + {{ item.shortName }} ({{ item.secid }})
          </button>
        </div>

        <div class="iis3-add-row iis3-gold-row">
          <span class="iis3-hint">Золото:</span>
          <button v-for="alt in IIS3_GOLD_ETF_ALTERNATIVES" :key="alt.secid" type="button"
            class="btn btn-secondary btn-sm" @click="onGold(alt.secid)">+ {{ alt.secid }}</button>
          <button type="button" class="btn btn-secondary btn-sm" @click="onGold('GLDRUB_TOM')">+ GLDRUB_TOM</button>
        </div>
      </div>
    </template>
  </div>
</template>
