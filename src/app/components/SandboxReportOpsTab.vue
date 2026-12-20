<script setup lang="ts">
import { computed, ref } from "vue";
import { formatNumber } from "@shared/format";
import { filterReportOperations } from "@shared/sandbox-report";
import type {
  SandboxOperationKind,
  SandboxOperationRow,
  SandboxReportScope,
} from "@shared/sandbox-report-types";

const props = defineProps<{
  operations: SandboxOperationRow[];
  hasMixedAccounts: boolean;
}>();

const scope = defineModel<SandboxReportScope>("scope", { default: "all" });
const selectedSecid = ref<string>("");
const selectedKind = ref<string>("");

const KIND_LABELS: Record<SandboxOperationKind, string> = {
  deposit: "Пополнение",
  buy: "Покупка",
  buffer_park: "Парковка в буфер",
  buffer_release: "Выход из буфера",
  coupon: "Купон",
  dividend: "Дивиденд",
  amortization: "Амортизация",
  redemption: "Погашение",
  reinvest: "Реинвест",
  tax_annual: "НДФЛ (год)",
  sell_exit: "Выход / продажа",
  tax_terminal: "НДФЛ (итог)",
  withdraw: "Вывод",
};

const SCOPE_OPTIONS: { value: SandboxReportScope; label: string }[] = [
  { value: "all", label: "Все" },
  { value: "iis3", label: "ИИС-3" },
  { value: "bs", label: "БС" },
];

const availableSecids = computed<string[]>(() => {
  const set = new Set<string>();
  for (const op of props.operations) {
    if (op.secid) set.add(op.secid);
  }
  return Array.from(set).sort();
});

const availableKinds = computed<SandboxOperationKind[]>(() => {
  const set = new Set<SandboxOperationKind>();
  for (const op of props.operations) set.add(op.kind);
  return Array.from(set);
});

const filteredOps = computed<SandboxOperationRow[]>(() =>
  filterReportOperations(props.operations, {
    scope: scope.value,
    secid: selectedSecid.value || null,
    kinds: selectedKind.value ? [selectedKind.value as SandboxOperationKind] : null,
  }),
);

const money = (n: number): string => formatNumber(Math.round(n));
const accountLabel = (acc: SandboxOperationRow["account"]): string => {
  if (acc === "iis3") return "ИИС-3";
  if (acc === "bs") return "БС";
  return "Портфель";
};
</script>

<template>
  <div>
    <div class="sbr-filters">
      <div class="sbr-filter-group">
        <span>Счёт:</span>
        <button
          v-for="opt in SCOPE_OPTIONS"
          :key="opt.value"
          type="button"
          class="sbr-tab"
          :class="{ 'sbr-tab--active': scope === opt.value }"
          @click="scope = opt.value"
        >
          {{ opt.label }}
        </button>
      </div>

      <label class="sbr-filter-group">
        <span>Тикер:</span>
        <select v-model="selectedSecid" class="sbr-select">
          <option value="">Все тикеры</option>
          <option v-for="id in availableSecids" :key="id" :value="id">{{ id }}</option>
        </select>
      </label>

      <label class="sbr-filter-group">
        <span>Тип:</span>
        <select v-model="selectedKind" class="sbr-select">
          <option value="">Все операции</option>
          <option v-for="k in availableKinds" :key="k" :value="k">{{ KIND_LABELS[k] }}</option>
        </select>
      </label>

      <span class="pf-section-meta tabular-nums">Показано: {{ filteredOps.length }}</span>
    </div>

    <p v-if="scope !== 'all' && props.hasMixedAccounts" class="sbr-note">
      Фильтр по одному счёту: прогрессивная шкала НДФЛ рассчитывается по совокупной налоговой базе обоих счетов (ИИС-3 + БС).
    </p>

    <div class="sbr-table-wrap">
      <table class="data-table sbx-table">
        <thead>
          <tr>
            <th>№</th>
            <th>Дата</th>
            <th>Счёт</th>
            <th>Тикер</th>
            <th>Операция</th>
            <th class="num">Сумма, ₽</th>
            <th class="num">НДФЛ, ₽</th>
            <th class="num">Реинвест, ₽</th>
            <th>Описание</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="op in filteredOps" :key="op.seq">
            <td class="tabular-nums">{{ op.seq }}</td>
            <td class="tabular-nums">{{ op.date }}</td>
            <td>{{ accountLabel(op.account) }}</td>
            <td class="tabular-nums">{{ op.secid ?? "—" }}</td>
            <td>{{ op.labelRu }}</td>
            <td class="num tabular-nums">{{ money(op.amountRub) }}</td>
            <td class="num tabular-nums">{{ op.taxRub > 0 ? money(op.taxRub) : "—" }}</td>
            <td class="num tabular-nums">{{ op.reinvestGainRub > 0 ? money(op.reinvestGainRub) : "—" }}</td>
            <td>{{ op.detailsRu }}</td>
          </tr>
          <tr v-if="filteredOps.length === 0">
            <td colspan="9" class="pf-section-meta">Операции по выбранным фильтрам не найдены.</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
