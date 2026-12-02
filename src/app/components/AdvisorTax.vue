<script setup lang="ts">
import { formatNumber } from "@shared/format";
import type { AdvisorTaxResult } from "@shared/advisor-types";

const props = defineProps<{ tax: AdvisorTaxResult }>();
const rub = (v: number): string => formatNumber(v) + " ₽";
</script>

<template>
  <p class="field-hint">Версия правил: {{ props.tax.taxRulesVersionRu }}</p>
  <p class="tax-info">Доход (брутто): {{ rub(props.tax.grossIncomeRub) }}</p>
  <p class="tax-info">Льгота по вкладам (агрегатная): {{ rub(props.tax.depositExemptionRub) }}</p>
  <p class="tax-info">Налоговая база: {{ rub(props.tax.taxableBaseRub) }}</p>
  <p class="tax-highlight">НДФЛ к уплате: {{ rub(props.tax.taxAmountRub) }}</p>
  <p class="tax-info">Эффективная ставка: {{ props.tax.effectiveRatePercent }} %</p>
  <hr>
  <p class="deposit-detail">ИИС-3: дедлайн открытия {{ props.tax.iis3DeadlineRu }} (последний год);
    освобождение до 30 млн ₽</p>
  <p class="deposit-detail">ЛДВ: {{ props.tax.ldvEligibleClasses }} класса-кандидата × 3 млн ₽/год
    владения; право после 3 лет с покупки (до — 0 ₽, порог)</p>
</template>
