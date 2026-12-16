<script setup lang="ts">
import { BOND_COUPON_UI_TEXT } from "@shared/bond-schedule";
import type { BondIssDetails, BondSearchItem } from "@shared/types";

defineProps<{
  searchQuery: string;
  candidates: BondSearchItem[];
  isSearching: boolean;
  isLoadingDetails: boolean;
  autoloadError: string;
  loadedBond: BondIssDetails | null;
  pendingOverwrite: { bond: BondIssDetails; stale: boolean } | null;
  isSameSecid: boolean;
}>();

const emit = defineEmits<{
  "update:searchQuery": [value: string];
  search: [];
  select: [secid: string];
  clear: [];
  confirmOverwrite: [];
  keepCoupons: [];
  cancelOverwrite: [];
}>();

function onQuery(event: Event): void {
  emit("update:searchQuery", (event.target as HTMLInputElement).value);
}
</script>

<template>
  <div class="bond-autoload">
    <div class="autoload-row">
      <input :value="searchQuery" type="text" class="form-control"
        placeholder="ISIN, код или название" @input="onQuery" @keyup.enter="emit('search')">
      <button type="button" class="btn btn-secondary" :disabled="isSearching"
        @click="emit('search')">
        {{ isSearching ? "Поиск..." : "Найти" }}
      </button>
    </div>
    <p v-if="autoloadError" class="form-error" role="alert">{{ autoloadError }}</p>
    <ul v-if="candidates.length > 0" class="candidate-list">
      <li v-for="candidate in candidates" :key="candidate.secid">
        <button type="button" class="candidate" :disabled="isLoadingDetails"
          @click="emit('select', candidate.secid)">
          {{ candidate.shortName }} · {{ candidate.isin ?? candidate.secid }}
          <span class="candidate-cta">Загрузить</span>
        </button>
      </li>
    </ul>
    <p v-if="candidates.length > 1" class="field-hint">
      Выберите бумагу из списка — форма заполнится после выбора.
    </p>
    <p v-if="loadedBond" class="loaded-bond">
      {{ loadedBond.shortName }} · {{ loadedBond.isin ?? loadedBond.secid }}
      <button type="button" class="link-btn" @click="emit('clear')">сбросить</button>
    </p>
    <p v-if="loadedBond?.quoteTime" class="field-hint">
      Котировка: {{ loadedBond.priceSource }} в {{ loadedBond.quoteTime }}
    </p>
    <!-- TD-60: inline-подтверждение перезаписи (без window.confirm — §7 AGENTS.md). -->
    <div v-if="pendingOverwrite !== null" class="overwrite-banner" role="status" aria-live="polite">
      <p>{{ isSameSecid ? BOND_COUPON_UI_TEXT.OVERWRITE_SAME_PROMPT : BOND_COUPON_UI_TEXT.OVERWRITE_OTHER_PROMPT }}</p>
      <template v-if="isSameSecid">
        <button type="button" class="btn btn-secondary btn-sm" @click="emit('confirmOverwrite')">
          {{ BOND_COUPON_UI_TEXT.OVERWRITE_CONFIRM_ALL }}
        </button>
        <button type="button" class="btn btn-secondary btn-sm" @click="emit('keepCoupons')">
          {{ BOND_COUPON_UI_TEXT.OVERWRITE_KEEP_COUPONS }}
        </button>
      </template>
      <button v-else type="button" class="btn btn-secondary btn-sm" @click="emit('confirmOverwrite')">
        {{ BOND_COUPON_UI_TEXT.OVERWRITE_LOAD_NEW }}
      </button>
      <button type="button" class="btn btn-secondary btn-sm" @click="emit('cancelOverwrite')">
        {{ BOND_COUPON_UI_TEXT.OVERWRITE_CANCEL }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.bond-autoload {
  margin-bottom: 1.25rem;
}

.autoload-row {
  display: flex;
  gap: 0.5rem;
}

.autoload-row .form-control {
  flex: 1;
}

.candidate-list {
  list-style: none;
  margin: 0.5rem 0 0;
  padding: 0;
}

.candidate {
  width: 100%;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--color-divider);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text-primary);
  text-align: left;
  cursor: pointer;
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
}

.candidate-cta {
  color: var(--color-primary);
  white-space: nowrap;
}

.loaded-bond {
  margin-top: 0.5rem;
  font-size: 0.9rem;
  color: var(--color-text-secondary);
}

.link-btn {
  border: none;
  background: none;
  color: var(--color-primary);
  cursor: pointer;
  text-decoration: underline;
  padding: 0;
}

.overwrite-banner {
  margin-top: 0.5rem;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--color-warning);
  border-radius: var(--radius-md);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.overwrite-banner p {
  margin: 0;
  flex: 1 1 100%;
  font-size: 0.85rem;
  color: var(--color-warning);
}
</style>
