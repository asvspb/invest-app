<script setup lang="ts">
import { computed, ref } from "vue";
import type { TransactionRow } from "./usePortfolio";

const props = defineProps<{
  transactions: TransactionRow[];
  money: (value: number) => string;
}>();

const query = ref("");
const selectedKind = ref("");

const kinds = computed(() => {
  const unique: string[] = [];
  for (const tx of props.transactions) {
    if (!unique.includes(tx.kind)) unique.push(tx.kind);
  }
  return unique;
});

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  return props.transactions.filter((tx) => {
    if (selectedKind.value && tx.kind !== selectedKind.value) return false;
    if (!q) return true;
    return tx.secid.toLowerCase().includes(q) || (tx.reason ?? "").toLowerCase().includes(q);
  });
});

function resetFilter(): void {
  query.value = "";
  selectedKind.value = "";
}
</script>

<template>
  <section class="pf-section">
    <div class="pf-section-head">
      <h3>Журнал операций</h3>
      <div class="pf-journal-toolbar">
        <input type="search" class="form-control pf-search" v-model="query"
          placeholder="Поиск по тикеру или причине…" aria-label="Поиск операций">
        <select class="form-control form-select pf-kind-filter" v-model="selectedKind" aria-label="Тип операции">
          <option value="">Все типы</option>
          <option v-for="kind in kinds" :key="kind" :value="kind">{{ kind }}</option>
        </select>
      </div>
    </div>
    <div v-if="transactions.length === 0" class="pf-empty">
      <p>Операций пока нет.</p>
    </div>
    <div v-else-if="filtered.length === 0" class="pf-empty">
      <p>По выбранному фильтру операций не найдено.</p>
      <button type="button" class="btn btn-secondary" @click="resetFilter">Сбросить фильтр</button>
    </div>
    <div v-else class="table-scroll">
      <table class="pf-table">
        <thead>
          <tr><th>Дата</th><th>Тип</th><th>Счёт</th><th>Инструмент</th><th>Кол-во</th><th>Сумма, ₽</th><th class="pf-col-left">Причина</th></tr>
        </thead>
        <tbody>
          <tr v-for="tx in filtered" :key="tx.id">
            <td class="tabular-nums">{{ tx.ts.slice(0, 10) }}</td>
            <td>{{ tx.kind }}</td>
            <td>{{ tx.account_type }}</td>
            <td><span class="pf-secid">{{ tx.secid }}</span></td>
            <td class="tabular-nums">{{ tx.quantity }}</td>
            <td class="tabular-nums">{{ money(tx.amount_rub) }}</td>
            <td class="pf-col-left">{{ tx.reason ?? "—" }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
