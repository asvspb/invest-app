<script setup lang="ts">
import { formatNumber } from "@shared/format";
import type { AdvisorTaxResult, PortfolioSummary } from "@shared/advisor-types";

const props = defineProps<{ summary: PortfolioSummary; tax: AdvisorTaxResult }>();
const rub = (v: number): string => formatNumber(v) + " ₽";
</script>

<template>
  <p class="tax-info">Доходность (брутто): {{ props.summary.weightedYieldGross }} %</p>
  <p class="tax-highlight">Доходность (нетто): {{ props.tax.netYieldPercent }} %</p>
  <p class="tax-info">Дюрация портфеля: {{ props.summary.weightedDuration }} лет</p>
  <p class="tax-info">Гос-экспозиция (§13): ≈ {{ props.summary.stateExposurePercent }} %</p>
  <p class="deposit-highlight">Доход в месяц (нетто): {{ rub(props.tax.netIncomeRub / 12) }}</p>
  <p class="deposit-detail">Капитал через 3 / 5 лет: {{ rub(props.summary.futureCapital3y) }} /
    {{ rub(props.summary.futureCapital5y) }}</p>
</template>
