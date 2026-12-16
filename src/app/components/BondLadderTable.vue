<script setup lang="ts">
import { ref } from "vue";
import { formatDecimal } from "@shared/format";
import type { BondIssDetails } from "@shared/types";
import type { LadderRung } from "@shared/bond-ladder";
import { useBondAutoload } from "./useBondAutoload";

defineProps<{
  rungs: LadderRung[];
  unfilled: Array<{ targetDate: string; reason: string }>;
}>();

const emit = defineEmits<{
  replace: [index: number, bond: BondIssDetails];
  removeManual: [id: string];
}>();

const {
  searchQuery,
  candidates,
  isSearching,
  autoloadError,
  searchBonds,
  selectBond,
  clearAutoload,
} = useBondAutoload();

const replacingIndex = ref<number | null>(null);

function startReplace(index: number): void {
  replacingIndex.value = index;
  clearAutoload();
  searchQuery.value = "";
}

async function choose(secid: string): Promise<void> {
  if (replacingIndex.value === null) return;
  const data = await selectBond(secid);
  if (data === null) return;
  const bond = data.bond;
  emit("replace", replacingIndex.value, bond);
  replacingIndex.value = null;
  clearAutoload();
}

const money = (value: number): string => formatDecimal(value) + " ₽";
</script>

<template>
  <div class="ladder-table-wrap">
    <div v-if="replacingIndex !== null" class="replace-box">
      <div class="replace-row">
        <input v-model="searchQuery" type="text" class="form-control"
          placeholder="ISIN, код или название" @keyup.enter="searchBonds">
        <button type="button" class="btn btn-secondary" :disabled="isSearching" @click="searchBonds">
          {{ isSearching ? "Поиск..." : "Найти" }}
        </button>
        <button type="button" class="btn btn-secondary" @click="replacingIndex = null">Отмена</button>
      </div>
      <p v-if="autoloadError" class="form-error" role="alert">{{ autoloadError }}</p>
      <ul v-if="candidates.length > 0" class="candidates">
        <li v-for="candidate in candidates" :key="candidate.secid">
          <button type="button" class="candidate" @click="choose(candidate.secid)">
            {{ candidate.shortName }} · {{ candidate.isin ?? candidate.secid }}
          </button>
        </li>
      </ul>
    </div>

    <div class="table-scroll">
      <table class="ladder-table">
        <thead>
          <tr>
            <th>№</th>
            <th>Цель</th>
            <th>Бумага</th>
            <th>Погашение</th>
            <th>Лоты (шт.)</th>
            <th>Затраты</th>
            <th>Купоны</th>
            <th>YTM</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="rung in rungs" :key="rung.index">
            <td>{{ rung.isManual ? "—" : rung.index }}</td>
            <td>{{ rung.targetDate }}</td>
            <td class="left">
              {{ rung.bond.shortName }}
              <span class="badge" :class="{ manual: rung.isManual }">
                {{ rung.isManual ? "Вручную" : "Авто" }}
              </span>
            </td>
            <td>{{ rung.bond.matDate }}</td>
            <td>{{ rung.lots }} ({{ rung.quantity }})</td>
            <td>{{ money(rung.cost) }}</td>
            <td>{{ money(rung.coupons) }}</td>
            <td>{{ formatDecimal(rung.ytmPercent) }} %</td>
            <td>
              <button v-if="rung.isManual" type="button" class="link-btn"
                @click="emit('removeManual', rung.manualId ?? '')">
                Удалить
              </button>
              <button v-else type="button" class="link-btn" @click="startReplace(rung.index)">
                Заменить
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="unfilled.length > 0" class="unfilled">
      <p>Незаполненные ступени:</p>
      <ul>
        <li v-for="gap in unfilled" :key="gap.targetDate">
          {{ gap.targetDate }} — {{ gap.reason }}
        </li>
      </ul>
    </div>

    <ul v-if="rungs.some((rung) => rung.warnings.length > 0)" class="rung-warnings">
      <li v-for="rung in rungs" :key="rung.index">
        <template v-if="rung.warnings.length > 0">
          {{ rung.isManual ? "Ручная ступень" : `Ступень ${rung.index}` }}:
          {{ rung.warnings.join("; ") }}
        </template>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.ladder-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85rem;
}

.ladder-table th,
.ladder-table td {
  padding: 0.4rem 0.45rem;
  text-align: right;
  border-bottom: 1px solid var(--color-divider);
  white-space: nowrap;
}

.ladder-table th:nth-child(-n + 4),
.ladder-table td:nth-child(-n + 4) {
  text-align: left;
}

.replace-box {
  margin-bottom: 0.75rem;
}

.replace-row {
  display: flex;
  gap: 0.5rem;
}

.replace-row .form-control {
  flex: 1;
}

.candidates {
  list-style: none;
  margin: 0.5rem 0 0;
  padding: 0;
}

.candidate {
  width: 100%;
  padding: 0.45rem 0.6rem;
  border: 1px solid var(--color-divider);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text-primary);
  text-align: left;
  cursor: pointer;
}

.link-btn {
  border: none;
  background: none;
  color: var(--color-primary);
  cursor: pointer;
  text-decoration: underline;
  padding: 0;
}

.badge {
  margin-left: 0.35rem;
  padding: 0.1rem 0.35rem;
  border-radius: var(--radius-sm, 4px);
  background: var(--color-divider);
  color: var(--color-text-secondary);
  font-size: 0.75rem;
  white-space: nowrap;
}

.badge.manual {
  background: var(--color-primary);
  color: var(--color-on-primary);
}

.unfilled,
.rung-warnings {
  margin: 0.75rem 0;
  font-size: 0.85rem;
  color: var(--color-warning);
}

.unfilled ul,
.rung-warnings {
  padding-left: 1.1rem;
}
</style>
