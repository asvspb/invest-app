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
  <div class="adv-kpi-grid">
    <div class="adv-kpi-card">
      <span class="adv-kpi-label">Доходность нетто</span>
      <span class="adv-kpi-value">{{ props.tax.netYieldPercent }} %</span>
      <span class="adv-kpi-sub">брутто {{ pct(props.summary.weightedYieldGross) }} %</span>
    </div>
    <div class="adv-kpi-card">
      <span class="adv-kpi-label">Доход в месяц (нетто)</span>
      <span class="adv-kpi-value">{{ rub(props.tax.netIncomeRub / 12) }}</span>
      <span class="adv-kpi-sub">после НДФЛ</span>
    </div>
    <div class="adv-kpi-card">
      <span class="adv-kpi-label">Капитал через 3 года</span>
      <span class="adv-kpi-value">{{ rub(props.summary.futureCapital3y) }}</span>
      <span class="adv-kpi-sub">через 5 лет: {{ rub(props.summary.futureCapital5y) }}</span>
    </div>
    <div class="adv-kpi-card">
      <span class="adv-kpi-label">Дюрация</span>
      <span class="adv-kpi-value">{{ props.summary.weightedDuration }} лет</span>
      <span class="adv-kpi-sub">гос-риск §13 ≈ {{ props.summary.stateExposurePercent }} %</span>
    </div>
  </div>
  <p v-if="props.externalCushionRub !== undefined" class="adv-note-row">
    Внешний резерв (вне советника): {{ rub(props.externalCushionRub) }} —
    ФДМ 1,2 млн + лестница вкладов 4 × 1,2 млн [факт]
  </p>
</template>
