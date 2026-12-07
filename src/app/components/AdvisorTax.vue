<script setup lang="ts">
import { computed } from "vue";
import { formatNumber } from "@shared/format";
import type { AdvisorTaxResult } from "@shared/advisor-types";
import {
  NDFL_2027_BRACKETS_RU,
  NDFL_2027_CHANGES_RU,
  NDFL_2027_SOURCE_NOTE_RU,
  calcIisTerminalBenefit,
} from "@shared/advisor-tax";

const props = defineProps<{ tax: AdvisorTaxResult; horizonYears: number }>();
const rub = (v: number): string => formatNumber(v) + " ₽";
const terminalBenefit = computed(() =>
  calcIisTerminalBenefit(
    props.tax.taxSavedRub ?? 0,
    props.tax.netYieldPercent / 100,
    props.horizonYears,
  ),
);
</script>

<template>
  <p class="field-hint">Версия правил: {{ props.tax.taxRulesVersionRu }}</p>
  <p class="tax-info">Доход (брутто): {{ rub(props.tax.grossIncomeRub) }}</p>
  <p class="tax-info">Льгота по вкладам (агрегатная): {{ rub(props.tax.depositExemptionRub) }}</p>
  <p class="tax-info">Налоговая база: {{ rub(props.tax.taxableBaseRub) }}</p>
  <p class="tax-highlight">НДФЛ к уплате: {{ rub(props.tax.taxAmountRub) }}</p>
  <p class="tax-info">Эффективная ставка: {{ props.tax.effectiveRatePercent }} %</p>
  <template v-if="props.tax.iisRub !== undefined">
    <hr>
    <h4 class="tax-title">Разбивка по местам учёта</h4>
    <p class="deposit-detail">На ИИС-3: {{ rub(props.tax.iisRub) }} — доход
      {{ rub(props.tax.iisGrossIncomeRub ?? 0) }}, НДФЛ 0 ₽ (льгота ≤ 30 млн при закрытии
      после 5 лет, реинвест внутри счёта)</p>
    <p class="deposit-detail">На обычном счёте: {{ rub(props.tax.bsRub ?? 0) }} — доход
      {{ rub(props.tax.bsGrossIncomeRub ?? 0) }}</p>
    <p class="deposit-detail">НДФЛ, если бы весь капитал был на обычном счёте:
      {{ rub(props.tax.taxIfAllOnRegularRub ?? 0) }}</p>
    <p class="tax-highlight">Экономия ИИС-3 за год: {{ rub(props.tax.taxSavedRub ?? 0) }}</p>
    <p class="tax-highlight">Та же экономия за {{ props.horizonYears }} лет с реинвестом
      по нетто-доходности ({{ props.tax.netYieldPercent }} %): {{ rub(terminalBenefit) }}
      [модель: аннуитет, экономия в конце года]</p>
    <p class="deposit-detail">При закрытии после {{ props.horizonYears }} лет: финансовый
      результат до 30 млн ₽ освобождается — включая дисконт ОФЗ/корпоратов к номиналу</p>
    <p class="field-hint">Аллокация считается одинаковой на обеих частях [модель]</p>
  </template>
  <hr>
  <p class="deposit-detail">ИИС-3: дедлайн открытия {{ props.tax.iis3DeadlineRu }} (последний год);
    освобождение до 30 млн ₽</p>
  <p class="deposit-detail">ЛДВ: {{ props.tax.ldvEligibleClasses }} класса-кандидата × 3 млн ₽/год
    владения; право после 3 лет с покупки (до — 0 ₽, порог)</p>
  <hr>
  <h4 class="tax-title">С 01.01.2027 — 363-ФЗ: основная база 13–22%</h4>
  <p class="field-hint">Проценты по вкладам — отдельная пассивная база 13/15% (порог 2,4 млн), расчёт ниже учитывает это.</p>
  <p class="field-hint">{{ NDFL_2027_SOURCE_NOTE_RU }}</p>
<div class="table-scroll">
  <table class="adv-table">
    <thead>
      <tr><th>Часть базы за год</th><th>Ставка</th></tr>
    </thead>
    <tbody>
      <tr v-for="bracket in NDFL_2027_BRACKETS_RU" :key="bracket.rangeRu">
        <td>{{ bracket.rangeRu }}</td>
        <td>{{ bracket.rateRu }}</td>
      </tr>
    </tbody>
  </table>
    </div>
  <p v-for="line in NDFL_2027_CHANGES_RU" :key="line" class="deposit-detail">• {{ line }}</p>
</template>
