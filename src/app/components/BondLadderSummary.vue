<script setup lang="ts">
import { computed } from "vue";
import { formatDecimal } from "@shared/format";
import type { LadderResult } from "@shared/bond-ladder";
import BondYearTaxTable from "./BondYearTaxTable.vue";

const props = defineProps<{ result: LadderResult }>();

const money = (value: number): string => formatDecimal(value) + " ₽";
const percent = (value: number): string => formatDecimal(value) + " %";
const signed = (value: number): string => (value >= 0 ? "+" : "") + money(value);

/** Headline follows the selected scenario; the base stays visible as a note. */
const hero = computed(() => {
  const r = props.result;
  const rv = r.reinvest;
  if (!rv) {
    return {
      title: "Чистая прибыль",
      profit: signed(r.netProfit),
      profitNote: null as string | null,
      xirrLabel: "XIRR портфеля",
      xirr: r.xirrPercent === null ? "—" : percent(r.xirrPercent),
      xirrNote: null as string | null,
    };
  }
  return {
    title: "Чистая прибыль с реинвестированием",
    profit: signed(rv.netProfit),
    profitNote: `без реинвестирования: ${signed(r.netProfit)} · эффект ${signed(rv.effectRub)}`,
    xirrLabel: "XIRR с реинвестированием",
    xirr: rv.xirrPercent === null ? "—" : percent(rv.xirrPercent),
    xirrNote: r.xirrPercent === null ? null : `без реинвестирования: ${percent(r.xirrPercent)}`,
  };
});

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
    <p class="deposit-highlight">{{ hero.title }}: <span>{{ hero.profit }}</span></p>
    <p v-if="hero.profitNote" class="field-hint">{{ hero.profitNote }}</p>
    <p class="deposit-highlight final-deposit">
      Средневзвешенная YTM: <span>{{ percent(result.averageYieldPercent) }}</span>
    </p>
    <p class="deposit-highlight">
      {{ hero.xirrLabel }}:
      <span>{{ hero.xirr }}</span>
    </p>
    <p v-if="hero.xirrNote" class="field-hint">{{ hero.xirrNote }}</p>

    <ul v-if="result.warnings.length > 0" class="ladder-warnings">
      <li v-for="warning in result.warnings" :key="warning">{{ warning }}</li>
    </ul>

    <p v-if="result.overBudget > 0" class="over-budget">
      Ручные ступени превышают капитал на {{ money(result.overBudget) }}
    </p>

    <template v-if="result.reinvest">
      <hr class="result-divider">
      <h3 class="deposit-title">С реинвестированием купонов</h3>
      <p>
        Эффект:
        <span>{{ money(result.reinvest.effectRub) }}</span>
        <template v-if="result.reinvest.effectXirrPp !== null">
          ({{ result.reinvest.effectXirrPp >= 0 ? "+" : "" }}{{ result.reinvest.effectXirrPp.toFixed(2) }} п.п. к XIRR)
        </template>
      </p>
      <p v-if="result.reinvest.xirrPercent !== null">
        XIRR с реинвестом: <span>{{ percent(result.reinvest.xirrPercent) }}</span>
      </p>
      <p v-if="result.reinvest.mode === 'buffer'">
        Проценты буфера: <span>{{ money(result.reinvest.bufferInterestGross) }}</span>
      </p>
      <p>Остаток кэша: <span>{{ money(result.reinvest.endingCashBuffer) }}</span></p>
      <p>ИТОГО к {{ result.reinvest.horizonDate }}: <span>{{ money(result.reinvest.finalAmount) }}</span></p>
      <ul v-if="result.reinvest.purchasesByRung.length > 0" class="ladder-warnings">
        <li v-for="purchase in result.reinvest.purchasesByRung" :key="purchase.secid">
          {{ purchase.shortName }}: +{{ purchase.extraLots }} лот(ов) на
          {{ money(purchase.spentRub) }}
        </li>
      </ul>
      <p class="field-hint">
        Тело погашенных ступеней не роллируется в будущие выпуски.
        <template v-if="result.reinvest.mode === 'nearest_rung'">
          НКД докупки оценён линейно по соседним датам купонов.
        </template>
        <template v-else>
          Эффект — только на купонах: начальный остаток cash не реинвестируется.
        </template>
      </p>
    </template>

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
