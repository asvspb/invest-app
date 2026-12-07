<script setup lang="ts">
import { computed } from "vue";
import { formatDecimal } from "@shared/format";
import type { BondResultV2 } from "@shared/bonds-v2";
import BondYearTaxTable from "./BondYearTaxTable.vue";
import StackedBar from "./ui/StackedBar.vue";

const props = defineProps<{ result: BondResultV2 | null }>();
const emit = defineEmits<{ "open-details": [] }>();

const money = (value: number | undefined): string => formatDecimal(value ?? 0) + " ₽";
const percent = (value: number | undefined): string => formatDecimal(value ?? 0) + " %";

const segments = computed(() => {
  const r = props.result;
  if (!r || r.totalInvested <= 0) return [];
  const list = [
    { id: "invested", label: "Вложено", value: r.totalInvested },
    { id: "coupons", label: "Купоны", value: Math.max(0, r.totalCoupons) },
    { id: "price", label: "Курсовая разница", value: Math.max(0, r.priceDiff) },
    { id: "nkd", label: "Сальдо НКД", value: Math.max(0, r.nkdDiff) },
    { id: "costs", label: "Комиссии и НДФЛ", value: r.totalCommission + r.taxAmount },
  ];
  // StackedBar сам отфильтрует value <= 0; проценты считаются от суммы положительных потоков.
  return list.map((segment) => ({
    ...segment,
    formattedValue: `${formatDecimal(segment.value)} ₽`,
  }));
});

const rows = computed(() => {
  const r = props.result;
  if (!r) return [];
  return [
    { term: "Вложено", value: money(r.totalInvested) },
    { term: `Купонный доход (${r.couponCount} шт.)`, value: money(r.totalCoupons) },
    { term: "Курсовая разница", value: money(r.priceDiff) },
    { term: "Сальдо НКД", value: money(r.nkdDiff) },
    { term: "Комиссии", value: money(r.totalCommission) },
    { term: "Итого НДФЛ", value: money(r.taxAmount), strong: true },
    { term: "Доходность за период", value: percent(r.periodYieldPercent) },
    { term: "Простая годовая", value: percent(r.annualYieldPercent) },
    { term: "ИТОГО на руках", value: money(r.finalAmount), strong: true },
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
        <span class="calc-hero-label">Чистый результат</span>
        <span class="calc-hero-value"
          :class="result.netProfit >= 0 ? 'profit-positive' : 'profit-negative'">
          {{ (result.netProfit >= 0 ? "+" : "") + money(result.netProfit) }}
        </span>
        <div class="calc-hero-metrics">
          <div class="calc-hero-metric">
            <span class="calc-hero-metric-label">Доходность годовых</span>
            <span class="calc-hero-metric-value">{{ percent(result.annualYieldPercent) }}</span>
          </div>
          <div class="calc-hero-metric">
            <span class="calc-hero-metric-label">Всего на руках</span>
            <span class="calc-hero-metric-value">{{ money(result.finalAmount) }}</span>
          </div>
          <div class="calc-hero-metric">
            <span class="calc-hero-metric-label">НДФЛ</span>
            <span class="calc-hero-metric-value">{{ money(result.taxAmount) }}</span>
          </div>
        </div>
      </div>

      <StackedBar :segments="segments" title="Структура потоков" />

      <dl class="calc-kv-list">
        <div v-for="row in rows" :key="row.term" class="calc-kv-row"
          :class="{ 'calc-kv-strong': row.strong }">
          <dt>{{ row.term }}</dt>
          <dd :class="row.strong ? 'profit-positive' : ''">{{ row.value }}</dd>
        </div>
      </dl>

      <h3 class="calc-section-title">НДФЛ по годам</h3>
      <BondYearTaxTable :rows="result.yearTaxes" />
      <p class="field-hint">
        Оценочный расчёт, не налоговая консультация. Агент удерживает НДФЛ
        с купонов при выплате и с реализации отдельно.
      </p>

      <div class="calc-actions-bar">
        <button type="button" class="btn btn-secondary btn-sm" @click="emit('open-details')">
          Детали расчёта</button>
      </div>
    </template>
  </div>
</template>
