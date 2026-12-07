<script setup lang="ts">
import { computed } from "vue";
import { formatDecimal, formatNumber } from "@shared/format";
import type { DepositResult } from "@shared/deposit";
import StackedBar from "./ui/StackedBar.vue";

const props = defineProps<{ result: DepositResult | null }>();
const emit = defineEmits<{ "open-details": [] }>();

const money = (value: number | undefined): string => formatNumber(value ?? 0) + " ₽";
const netProfit = computed(() =>
  props.result ? props.result.totalProfit - props.result.tax.taxAmount : 0);

const segments = computed(() => {
  const r = props.result;
  if (!r) return [];
  const list = [
    { id: "initial", label: "Вклад", value: r.initialAmount },
    { id: "deposits", label: "Пополнения", value: r.totalDeposits },
    { id: "profit", label: "Чистые проценты", value: r.totalProfit - r.tax.taxAmount },
    { id: "tax", label: "НДФЛ", value: r.tax.taxAmount },
  ];
  return list.map((segment) => ({
    ...segment,
    formattedValue: `${formatNumber(segment.value)} ₽`,
  }));
});

const rows = computed(() => {
  const r = props.result;
  if (!r) return [];
  return [
    { term: "Прибыль в месяц", value: money(r.monthlyProfit) },
    { term: "Прибыль за год", value: money(r.yearlyProfit) },
    { term: "Начальный вклад", value: money(r.initialAmount) },
    { term: "Пополнения", value: money(r.totalDeposits) },
    { term: "Начисленные проценты", value: money(r.totalProfit) },
    { term: "Необлагаемый лимит", value: `${formatNumber(r.tax.yearlyLimit)} ₽/год` },
    { term: "Облагаемая сумма", value: money(r.tax.taxableIncome) },
    { term: "Налог к уплате (НДФЛ)", value: money(r.tax.taxAmount), strong: true },
    { term: "Итоговый депозит", value: money(r.finalAmount), strong: true },
  ];
});
</script>

<template>
  <div class="result">
    <div v-if="!result" class="empty-state">
      <span class="empty-state-title">Расчёт ещё не выполнен</span>
      Заполните параметры слева, чтобы увидеть расчёт.
    </div>

    <template v-else>
      <div class="calc-hero">
        <span class="calc-hero-label">ИТОГО на руках</span>
        <span class="calc-hero-value profit-positive">{{ money(result.finalAmount) }}</span>
        <div class="calc-hero-metrics">
          <div class="calc-hero-metric">
            <span class="calc-hero-metric-label">Чистая прибыль</span>
            <span class="calc-hero-metric-value profit-positive">{{ money(netProfit) }}</span>
          </div>
          <div class="calc-hero-metric">
            <span class="calc-hero-metric-label">Прибыль за год</span>
            <span class="calc-hero-metric-value">{{ money(result.yearlyProfit) }}</span>
          </div>
          <div class="calc-hero-metric">
            <span class="calc-hero-metric-label">НДФЛ</span>
            <span class="calc-hero-metric-value">{{ money(result.tax.taxAmount) }}</span>
          </div>
        </div>
      </div>

      <StackedBar :segments="segments" title="Структура итоговой суммы" />

      <dl class="calc-kv-list">
        <div v-for="row in rows" :key="row.term" class="calc-kv-row"
          :class="{ 'calc-kv-strong': row.strong }">
          <dt>{{ row.term }}</dt>
          <dd :class="row.strong ? 'profit-positive' : ''">{{ row.value }}</dd>
        </div>
      </dl>

      <div class="calc-actions-bar">
        <button type="button" class="btn btn-secondary btn-sm" @click="emit('open-details')">
          Детали расчёта</button>
      </div>
    </template>
  </div>
</template>
