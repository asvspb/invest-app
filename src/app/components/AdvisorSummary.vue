<script setup lang="ts">
import { formatNumber } from "@shared/format";
import type { AdvisorTaxResult, PortfolioSummary } from "@shared/advisor-types";

const props = defineProps<{
  summary: PortfolioSummary;
  tax: AdvisorTaxResult;
  /** TD-30 (часть B): внешний резерв вне советника — только отображение. */
  externalCushionRub?: number;
}>();
const rub = (v: number): string => formatNumber(v) + " ₽";
const pct = (v: number): string => v.toFixed(2);
</script>

<template>
  <p class="tax-info">Доходность μ(H) брутто: {{ pct(props.summary.weightedYieldGross) }} %</p>
  <p class="tax-highlight">Доходность после налога: {{ props.tax.netYieldPercent }} %</p>
  <p class="tax-info">Дюрация портфеля: {{ props.summary.weightedDuration }} лет</p>
  <p class="tax-info">Гос-экспозиция (§13): ≈ {{ props.summary.stateExposurePercent }} %</p>
  <p class="deposit-highlight">Доход в месяц (нетто): {{ rub(props.tax.netIncomeRub / 12) }}</p>
  <p class="deposit-detail">Капитал через 3 / 5 лет: {{ rub(props.summary.futureCapital3y) }} /
    {{ rub(props.summary.futureCapital5y) }}</p>
  <p v-if="props.externalCushionRub !== undefined" class="deposit-detail">
    Внешний резерв (вне советника): {{ rub(props.externalCushionRub) }} —
    ФДМ 1,2 млн + лестница вкладов 4 × 1,2 млн [факт]</p>
</template>
