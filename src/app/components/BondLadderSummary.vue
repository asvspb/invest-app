<script setup lang="ts">
import { formatDecimal } from "@shared/format";
import type { LadderResult } from "@shared/bond-ladder";
import BondYearTaxTable from "./BondYearTaxTable.vue";

defineProps<{ result: LadderResult }>();

const money = (value: number): string => formatDecimal(value) + " ₽";
const percent = (value: number): string => formatDecimal(value) + " %";

function rungWord(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return "ступень";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return "ступени";
  return "ступеней";
}
</script>

<template>
  <div class="ladder-summary">
    <h2>Лестница: {{ result.rungs.length }} {{ rungWord(result.rungs.length) }}</h2>
    <p>Вложено: <span>{{ money(result.totalInvested) }}</span></p>
    <p>Остаток cash: <span>{{ money(result.leftoverCash) }}</span></p>
    <p>Купоны: <span>{{ money(result.totalCoupons) }}</span></p>
    <p>Погашение: <span>{{ money(result.totalRedemption) }}</span></p>
    <p>Прибыль до налога: <span>{{ money(result.profitBeforeTax) }}</span></p>
    <p class="tax-info tax-highlight">НДФЛ: <span>{{ money(result.taxAmount) }}</span></p>
    <p class="deposit-highlight">Чистая прибыль: <span>{{ money(result.netProfit) }}</span></p>
    <p class="deposit-highlight final-deposit">
      Средневзвешенная YTM: <span>{{ percent(result.averageYieldPercent) }}</span>
    </p>

    <ul v-if="result.warnings.length > 0" class="ladder-warnings">
      <li v-for="warning in result.warnings" :key="warning">{{ warning }}</li>
    </ul>

    <p v-if="result.overBudget > 0" class="over-budget">
      Ручные ступени превышают капитал на {{ money(result.overBudget) }}
    </p>

    <hr class="result-divider">
    <h3 class="deposit-title">НДФЛ по годам</h3>
    <BondYearTaxTable :rows="result.yearTaxes" />
    <p class="field-hint">
      Оценочный расчёт, не налоговая консультация. Купоны и реализация облагаются
      по календарным годам; агент удерживает налог отдельно.
    </p>
  </div>
</template>

<style scoped>
.ladder-warnings {
  margin: 0.75rem 0;
  padding-left: 1.1rem;
  color: var(--color-warning);
  font-size: 0.85rem;
}

.over-budget {
  margin: 0.5rem 0;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--color-warning-border);
  background: var(--color-warning-light);
  border-radius: var(--radius-sm);
  color: var(--color-warning);
  font-weight: 600;
}
</style>
