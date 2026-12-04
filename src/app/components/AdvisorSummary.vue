<script setup lang="ts">
import { formatNumber } from "@shared/format";
import type { AdvisorTaxResult, PortfolioSummary } from "@shared/advisor-types";

const props = defineProps<{ summary: PortfolioSummary; tax: AdvisorTaxResult }>();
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
</template>
