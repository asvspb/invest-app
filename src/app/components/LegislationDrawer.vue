<script setup lang="ts">
import { SECTOR_LABELS_RU, SECTOR_WATCHLIST } from "@shared/sector-rules";
import { LEGAL_CATEGORIES } from "@shared/legislation-rules";
import { STAGE_LABELS_RU, UI_TEXT, isHttpUrl } from "./legislation-drawer-format";
import type { LegislationDrawerState } from "./useLegislationDrawer";
import AppDrawer from "./ui/AppDrawer.vue";

const props = defineProps<{ state: LegislationDrawerState }>();
const state = props.state;
const ui = UI_TEXT;

const sectorName = (key: string): string =>
  SECTOR_LABELS_RU[key as keyof typeof SECTOR_LABELS_RU] ?? key;

const ruleKeys = Object.values(LEGAL_CATEGORIES).flat();

const submitCreate = (): void => { void state.create(); };
const submitStage = (id: number): void => { void state.applyStage(id); };
const submitDelete = (id: number): void => { void state.remove(id); };
const submitReload = (): void => { void state.load(); };
</script>

<template>
  <AppDrawer :open="state.open.value" :title="ui.title" @close="state.hide">
    <p v-if="state.error.value" class="form-error" role="alert">{{ state.error.value }}</p>
    <p v-else-if="state.info.value" class="field-hint">{{ state.info.value }}</p>

    <div class="form-group">
      <label for="leg-filter-stage">{{ ui.filterLabel }}</label>
      <select id="leg-filter-stage" class="form-control form-select" v-model="state.filterStage.value">
        <option value="all">{{ ui.filterAll }}</option>
        <option v-for="s in state.stages" :key="s" :value="s">{{ STAGE_LABELS_RU[s] }}</option>
      </select>
    </div>

    <div v-if="state.loading.value" class="field-hint">{{ ui.loading }}</div>
    <p v-else-if="state.filtered.value.length === 0" class="field-hint">{{ ui.emptyList }}</p>
    <ul v-else class="leg-list">
      <li v-for="item in state.filtered.value" :key="item.id" class="leg-item">
        <p class="leg-item-title">
          {{ item.code ? `${item.code} · ` : "" }}{{ item.title }}
        </p>
        <p class="field-hint">
          {{ STAGE_LABELS_RU[item.stage] }} · с {{ item.stage_date }}
          <template v-if="item.effective_date"> · с {{ item.effective_date }}</template>
          · вероятность {{ item.probability ?? "—" }}
          <template v-if="item.impact_sectors"> · {{ item.impact_sectors }}</template>
        </p>
        <a v-if="isHttpUrl(item.source_url)" :href="item.source_url" target="_blank"
          rel="noopener noreferrer" class="leg-link">{{ ui.sourceLink }}</a>
        <ul v-if="item.ruleUpdateTasks?.length" class="leg-tasks">
          <li v-for="task in item.ruleUpdateTasks" :key="task">{{ task }}</li>
        </ul>
        <div class="leg-stage-row">
          <select class="form-control form-select" v-model="state.draftOf(item.id).stage"
            :aria-label="ui.stageBtn">
            <option v-for="s in state.stages" :key="s" :value="s">{{ STAGE_LABELS_RU[s] }}</option>
          </select>
          <input v-if="state.draftOf(item.id).stage === 'signed'
            || state.draftOf(item.id).stage === 'in_force'" type="date"
            class="form-control" v-model="state.draftOf(item.id).effDate"
            :aria-label="ui.effLabel">
          <input type="number" min="0" max="1" step="0.05" class="form-control"
            v-model="state.draftOf(item.id).probability" :aria-label="ui.stageProbLabel">
          <button type="button" class="btn btn-secondary btn-sm" :disabled="state.busy.value"
            @click="submitStage(item.id)">{{ ui.stageBtn }}</button>
          <button type="button" class="btn btn-secondary btn-sm" :disabled="state.busy.value"
            @click="submitDelete(item.id)">{{ ui.deleteBtn }}</button>
        </div>
      </li>
    </ul>

    <form id="legislation-form" @submit.prevent="submitCreate">
      <div class="form-group">
        <label for="leg-title">{{ ui.titleLabel }}</label>
        <input id="leg-title" type="text" class="form-control" v-model="state.fTitle.value">
      </div>
      <div class="form-group">
        <label for="leg-url">{{ ui.urlLabel }}</label>
        <input id="leg-url" type="url" class="form-control" v-model="state.fUrl.value">
      </div>
      <div class="form-group">
        <label for="leg-stage">{{ ui.filterLabel }}</label>
        <select id="leg-stage" class="form-control form-select" v-model="state.formStage.value">
          <option v-for="s in state.stages" :key="s" :value="s">{{ STAGE_LABELS_RU[s] }}</option>
        </select>
      </div>
      <div class="leg-form-grid">
        <div class="form-group">
          <label for="leg-date">{{ ui.dateLabel }}</label>
          <input id="leg-date" type="date" class="form-control" v-model="state.fDate.value">
        </div>
        <div class="form-group">
          <label for="leg-eff">{{ ui.effLabel }}</label>
          <input id="leg-eff" type="date" class="form-control" v-model="state.fEffective.value">
        </div>
        <div class="form-group">
          <label for="leg-prob">{{ ui.probLabel }}</label>
          <input id="leg-prob" type="number" min="0" max="1" step="0.05"
            class="form-control" v-model="state.fProbability.value">
        </div>
        <div class="form-group">
          <label for="leg-imp">{{ ui.impLabel }}</label>
          <select id="leg-imp" class="form-control form-select" v-model="state.fImportance.value">
            <option value="high">high</option>
            <option value="med">med</option>
            <option value="low">low</option>
          </select>
        </div>
      </div>
      <div class="form-group">
        <label for="leg-sectors">{{ ui.sectorLabel }}</label>
        <select id="leg-sectors" class="form-control form-select" multiple v-model="state.fSectors.value">
          <option v-for="s in SECTOR_WATCHLIST" :key="s.key" :value="s.key">{{ sectorName(s.key) }}</option>
        </select>
      </div>
      <div class="form-group">
        <label for="leg-rules">{{ ui.rulesLabel }}</label>
        <select id="leg-rules" class="form-control form-select" multiple v-model="state.fRules.value">
          <option v-for="r in ruleKeys" :key="r" :value="r">{{ r }}</option>
        </select>
      </div>
      <label class="leg-check">
        <input type="checkbox" v-model="state.fUnconfirmed.value"> {{ ui.unconfLabel }}
      </label>
    </form>

    <template #footer>
      <button type="button" class="btn btn-secondary" @click="state.hide">{{ ui.closeBtn }}</button>
      <button type="button" class="btn btn-secondary" :disabled="state.busy.value"
        @click="submitReload">{{ ui.reloadBtn }}</button>
      <button type="submit" class="btn btn-primary" form="legislation-form"
        :disabled="state.busy.value">{{ ui.createBtn }}</button>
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
.leg-stage-row .form-control[type="number"] { max-width: 6.5rem; }
.leg-form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 0.75rem; }
.leg-check { display: flex; gap: 0.4rem; align-items: center; font-size: 0.9rem; margin-bottom: 0.5rem; }
</style>
