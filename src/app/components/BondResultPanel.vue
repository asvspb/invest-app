<script setup lang="ts">
import { computed } from "vue";
import { formatDecimal } from "@shared/format";
import type { BondResultV2 } from "@shared/bonds-v2";
import BondYearTaxTable from "./BondYearTaxTable.vue";
import StackedBar from "./ui/StackedBar.vue";
import { buildBaseRows, buildBondHero, buildReinvestRows } from "./bond-result-view";

const props = defineProps<{ result: BondResultV2 | null }>();
const emit = defineEmits<{ "open-details": [] }>();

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

const hero = computed(() => (props.result === null ? null : buildBondHero(props.result)));
const rows = computed(() => (props.result === null ? [] : buildBaseRows(props.result)));
const reinvestRows = computed(() => (props.result === null ? [] : buildReinvestRows(props.result)));
</script>

<template>
  <div class="result">
    <div v-if="!result" class="empty-state">
      <span class="empty-state-title">Расчёт ещё не выполнен</span>
      Заполните параметры слева, чтобы увидеть расчёт.
    </div>

    <template v-else>
      <div v-if="hero" class="calc-hero">
        <span class="calc-hero-label">{{ hero.label }}</span>
        <span class="calc-hero-value"
          :class="hero.profitPositive ? 'profit-positive' : 'profit-negative'">
          {{ hero.profitText }}
        </span>
        <div class="calc-hero-metrics">
          <div v-for="metric in hero.metrics" :key="metric.label" class="calc-hero-metric">
            <span class="calc-hero-metric-label">{{ metric.label }}</span>
            <span class="calc-hero-metric-value">{{ metric.value }}</span>
          </div>
        </div>
        <p v-if="hero.effectNote" class="field-hint"
          :class="hero.effectPositive ? 'profit-positive' : 'profit-negative'">
          {{ hero.effectNote }}
        </p>
        <p v-if="hero.baseNote" class="field-hint">{{ hero.baseNote }}</p>
      </div>

      <StackedBar :segments="segments" title="Структура потоков" />

      <h3 v-if="result.reinvest" class="calc-section-title">Без реинвестирования (база)</h3>
      <dl class="calc-kv-list">
        <div v-for="row in rows" :key="row.term" class="calc-kv-row"
          :class="{ 'calc-kv-strong': row.strong }">
          <dt>{{ row.term }}</dt>
          <dd :class="row.strong ? 'profit-positive' : ''">{{ row.value }}</dd>
        </div>
      </dl>

      <template v-if="result.reinvest">
        <h3 class="calc-section-title">С реинвестированием</h3>
        <dl class="calc-kv-list">
          <div v-for="row in reinvestRows" :key="row.term" class="calc-kv-row"
            :class="{ 'calc-kv-strong': row.strong }">
            <dt>{{ row.term }}</dt>
            <dd :class="row.strong ? 'profit-positive' : ''">{{ row.value }}</dd>
          </div>
        </dl>
      </template>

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
