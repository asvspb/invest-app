<script setup lang="ts">
import { formatDecimal } from "@shared/format";
import type { BondResultV2 } from "@shared/bonds-v2";
import BondYearTaxTable from "./BondYearTaxTable.vue";

defineProps<{ result: BondResultV2 | null }>();

const money = (value: number | undefined): string => formatDecimal(value ?? 0) + " ₽";
const percent = (value: number | undefined): string => formatDecimal(value ?? 0) + " %";
</script>

<template>
  <div class="result">
    <p v-if="!result" class="field-hint">Заполните параметры и нажмите «Рассчитать»</p>

    <template v-else>
      <h2>Чистая прибыль: <span>{{ money(result.netProfit) }}</span></h2>
      <p>Вложено: <span>{{ money(result.totalInvested) }}</span></p>
      <p>Купонный доход: <span>{{ money(result.totalCoupons) }} ({{ result.couponCount }} шт.)</span></p>
      <p>Курсовая разница: <span>{{ money(result.priceDiff) }}</span></p>
      <p>Сальдо НКД: <span>{{ money(result.nkdDiff) }}</span></p>
      <p>Комиссии: <span>{{ money(result.totalCommission) }}</span></p>

      <hr class="result-divider">
      <h3 class="deposit-title">НДФЛ по годам</h3>
      <BondYearTaxTable :rows="result.yearTaxes" />
      <p class="tax-info tax-highlight">Итого НДФЛ: <span>{{ money(result.taxAmount) }}</span></p>
      <p class="field-hint">
        Оценочный расчёт, не налоговая консультация. Агент удерживает НДФЛ
        с купонов при выплате и с реализации отдельно.
      </p>

      <hr class="result-divider">
      <p class="deposit-highlight">Доходность за период: <span>{{ percent(result.periodYieldPercent) }}</span></p>
      <p class="deposit-detail">Простая годовая: <span>{{ percent(result.annualYieldPercent) }}</span></p>
      <p class="deposit-highlight final-deposit">ИТОГО на руках: <span>{{ money(result.finalAmount) }}</span></p>
    </template>
  </div>
</template>
