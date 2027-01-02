<script setup lang="ts">
import { ref } from "vue";
import { SECTOR_LABELS_RU, SECTOR_WATCHLIST } from "@shared/sector-rules";
import { LEGAL_CATEGORIES } from "@shared/legislation-rules";
import type { LegalStage } from "@shared/legislation-types";
import type { LegislationDrawerState } from "./useLegislationDrawer";
import AppDrawer from "./ui/AppDrawer.vue";

const props = defineProps<{ state: LegislationDrawerState }>();
const state = props.state;

const sectorName = (key: string): string =>
  SECTOR_LABELS_RU[key as keyof typeof SECTOR_LABELS_RU] ?? key;

const stageLabel: Record<LegalStage, string> = {
  introduced: "внесён",
  first_reading: "I чтение",
  second_reading: "II чтение",
  passed: "принят",
  signed: "подписан",
  in_force: "действует",
  rejected: "отклонён",
};

const ruleKeys = Object.values(LEGAL_CATEGORIES).flat();

/** Быстрый перевод стадии: выбор стадии + (для signed/in_force) дата вступления. */
const stageChoice = ref<LegalStage>("passed");
const stageEffDate = ref("");

const submitStage = (id: number): void => {
  void state.applyStage(id, stageChoice.value, stageEffDate.value);
};

const submitCreate = (): void => { void state.create(); };
const submitDelete = (id: number): void => { void state.remove(id); };
const submitReload = (): void => { void state.load(); };
</script>

<template>
  <AppDrawer :open="state.open.value" :title="state.ui.title" @close="state.hide">
    <p v-if="state.error.value" class="form-error" role="alert">{{ state.error.value }}</p>
    <p v-else-if="state.info.value" class="field-hint">{{ state.info.value }}</p>

    <div class="form-group">
      <label for="leg-filter-stage">{{ state.ui.filterLabel }}</label>
      <select id="leg-filter-stage" class="form-control form-select" v-model="state.filterStage.value">
        <option value="all">{{ state.ui.filterAll }}</option>
        <option v-for="s in state.stages" :key="s" :value="s">{{ stageLabel[s] }}</option>
      </select>
    </div>

    <div v-if="state.loading.value" class="field-hint">Загрузка…</div>
    <p v-else-if="state.filtered.value.length === 0" class="field-hint">{{ state.ui.emptyList }}</p>
    <ul v-else class="leg-list">
      <li v-for="item in state.filtered.value" :key="item.id" class="leg-item">
        <p class="leg-item-title">
          {{ item.code ? `${item.code} · ` : "" }}{{ item.title }}
        </p>
        <p class="field-hint">
          {{ stageLabel[item.stage] }} · с {{ item.stage_date }}
          <template v-if="item.effective_date"> · с {{ item.effective_date }}</template>
          · вероятность {{ item.probability ?? "—" }}
          <template v-if="item.impact_sectors"> · {{ item.impact_sectors }}</template>
        </p>
        <a v-if="item.source_url" :href="item.source_url" target="_blank"
          rel="noopener noreferrer" class="leg-link">источник</a>
        <ul v-if="item.ruleUpdateTasks.length" class="leg-tasks">
          <li v-for="task in item.ruleUpdateTasks" :key="task">{{ task }}</li>
        </ul>
        <div class="leg-stage-row">
          <select class="form-control form-select" v-model="stageChoice" :aria-label="state.ui.stageBtn">
            <option v-for="s in state.stages" :key="s" :value="s">{{ stageLabel[s] }}</option>
          </select>
          <input v-if="stageChoice === 'signed' || stageChoice === 'in_force'" type="date"
            class="form-control" v-model="stageEffDate" aria-label="Дата вступления в силу">
          <button type="button" class="btn btn-secondary btn-sm" :disabled="state.busy.value"
            @click="submitStage(item.id)">{{ state.ui.stageBtn }}</button>
          <button type="button" class="btn btn-secondary btn-sm" :disabled="state.busy.value"
            @click="submitDelete(item.id)">{{ state.ui.deleteBtn }}</button>
        </div>
      </li>
    </ul>

    <form id="legislation-form" @submit.prevent="submitCreate">
      <div class="form-group">
        <label for="leg-title">{{ state.ui.addLabel }}</label>
        <input id="leg-title" type="text" class="form-control" v-model="state.fTitle.value">
      </div>
      <div class="form-group">
        <label for="leg-url">{{ state.ui.urlLabel }}</label>
        <input id="leg-url" type="url" class="form-control" v-model="state.fUrl.value">
      </div>
      <div class="form-group">
        <label for="leg-stage">{{ state.ui.filterLabel }}</label>
        <select id="leg-stage" class="form-control form-select" v-model="state.formStage.value">
          <option v-for="s in state.stages" :key="s" :value="s">{{ stageLabel[s] }}</option>
        </select>
      </div>
      <div class="leg-form-grid">
        <div class="form-group">
          <label for="leg-date">Дата стадии</label>
          <input id="leg-date" type="date" class="form-control" v-model="state.fDate.value">
        </div>
        <div class="form-group">
          <label for="leg-eff">{{ state.ui.effLabel }}</label>
          <input id="leg-eff" type="date" class="form-control" v-model="state.fEffective.value">
        </div>
        <div class="form-group">
          <label for="leg-prob">{{ state.ui.probLabel }} (0–1)</label>
          <input id="leg-prob" type="number" min="0" max="1" step="0.05"
            class="form-control" v-model="state.fProbability.value">
        </div>
        <div class="form-group">
          <label for="leg-imp">{{ state.ui.impLabel }}</label>
          <select id="leg-imp" class="form-control form-select" v-model="state.fImportance.value">
            <option value="high">high</option>
            <option value="med">med</option>
            <option value="low">low</option>
          </select>
        </div>
      </div>
      <div class="form-group">
        <label for="leg-sectors">{{ state.ui.sectorLabel }}</label>
        <select id="leg-sectors" class="form-control form-select" multiple v-model="state.fSectors.value">
          <option v-for="s in SECTOR_WATCHLIST" :key="s.key" :value="s.key">{{ sectorName(s.key) }}</option>
        </select>
      </div>
      <div class="form-group">
        <label for="leg-rules">{{ state.ui.rulesLabel }}</label>
        <select id="leg-rules" class="form-control form-select" multiple v-model="state.fRules.value">
          <option v-for="r in ruleKeys" :key="r" :value="r">{{ r }}</option>
        </select>
      </div>
      <label class="leg-check">
        <input type="checkbox" v-model="state.fUnconfirmed.value"> {{ state.ui.unconfLabel }}
      </label>
    </form>

    <template #footer>
      <button type="button" class="btn btn-secondary" @click="state.hide">Закрыть</button>
      <button type="button" class="btn btn-secondary" :disabled="state.busy.value"
        @click="submitReload">{{ state.ui.reloadBtn }}</button>
      <button type="submit" class="btn btn-primary" form="legislation-form"
        :disabled="state.busy.value">{{ state.ui.createBtn }}</button>
    </template>
  </AppDrawer>
</template>

<style scoped>
.leg-list { list-style: none; margin: 0 0 1rem; padding: 0; display: flex; flex-direction: column; gap: 0.75rem; }
.leg-item { border: 1px solid var(--color-border, #ddd); border-radius: 8px; padding: 0.5rem 0.75rem; }
.leg-item-title { margin: 0 0 0.25rem; font-weight: 600; }
.leg-link { font-size: 0.85rem; }
.leg-tasks { margin: 0.35rem 0; padding-left: 1.1rem; font-size: 0.85rem; color: var(--color-text-secondary, #666); }
.leg-stage-row { display: flex; gap: 0.4rem; flex-wrap: wrap; margin-top: 0.4rem; }
.leg-stage-row .form-select { max-width: 11rem; }
.leg-form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 0.75rem; }
.leg-check { display: flex; gap: 0.4rem; align-items: center; font-size: 0.9rem; margin-bottom: 0.5rem; }
</style>
