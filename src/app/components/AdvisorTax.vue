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
  <dl class="adv-kv-list">
    <div class="adv-kv-row">
      <dt>Доход (брутто)</dt>
      <dd>{{ rub(props.tax.grossIncomeRub) }}</dd>
    </div>
    <div class="adv-kv-row">
      <dt>Льгота по вкладам (агрегатная)</dt>
      <dd>{{ rub(props.tax.depositExemptionRub) }}</dd>
    </div>
    <div class="adv-kv-row">
      <dt>Налоговая база</dt>
      <dd>{{ rub(props.tax.taxableBaseRub) }}</dd>
    </div>
    <div class="adv-kv-row adv-kv-accent">
      <dt>НДФЛ к уплате</dt>
      <dd>{{ rub(props.tax.taxAmountRub) }}</dd>
    </div>
    <div class="adv-kv-row">
      <dt>Эффективная ставка</dt>
      <dd>{{ props.tax.effectiveRatePercent }} %</dd>
    </div>
  </dl>

  <template v-if="props.tax.iisRub !== undefined">
    <h4 class="adv-kv-head">Разбивка по местам учёта (ИИС-3)</h4>
    <dl class="adv-kv-list">
      <div class="adv-kv-row">
        <dt>На ИИС-3</dt>
        <dd>{{ rub(props.tax.iisRub) }} — доход {{ rub(props.tax.iisGrossIncomeRub ?? 0) }},
          {{ props.tax.iisExempt === false ? "НДФЛ по 363-ФЗ (досрочное закрытие)" : "НДФЛ 0 ₽" }}</dd>
      </div>
      <div class="adv-kv-row">
        <dt>На обычном счёте</dt>
        <dd>{{ rub(props.tax.bsRub ?? 0) }} — доход {{ rub(props.tax.bsGrossIncomeRub ?? 0) }}</dd>
      </div>
      <div class="adv-kv-row">
        <dt>НДФЛ, если бы весь капитал был на обычном счёте</dt>
        <dd>{{ rub(props.tax.taxIfAllOnRegularRub ?? 0) }}</dd>
      </div>
      <div class="adv-kv-row adv-kv-accent">
        <dt>Экономия ИИС-3 за год</dt>
        <dd>{{ rub(props.tax.taxSavedRub ?? 0) }}</dd>
      </div>
      <div class="adv-kv-row">
        <dt>Та же экономия за {{ props.horizonYears }} лет с реинвестом по
          нетто-доходности ({{ props.tax.netYieldPercent }} %)</dt>
        <dd>{{ rub(terminalBenefit) }} [модель: аннуитет, экономия в конце года]</dd>
      </div>
    </dl>
    <p v-if="props.tax.iisWarningRu" class="form-error" role="alert">{{ props.tax.iisWarningRu }}</p>
    <p class="deposit-detail">При закрытии после {{ props.tax.iisMinYears ?? 5 }} лет
      (с {{ props.tax.iisUnlockYear ?? 2031 }} г.): финансовый результат до 30 млн ₽ освобождается —
      включая дисконт ОФЗ/корпоратов к номиналу (льгота ≤ 30 млн, реинвест внутри счёта)</p>
    <p class="field-hint">Аллокация считается одинаковой на обеих частях [модель]</p>
  </template>

  <p class="deposit-detail">ИИС-3: год открытия {{ props.tax.iisOpenYear ?? 2026 }},
    мин. срок {{ props.tax.iisMinYears ?? 5 }} лет (льгота с {{ props.tax.iisUnlockYear ?? 2031 }});
    освобождение до 30 млн ₽ (досрочное закрытие лишает льготы и требует возврата вычетов)</p>
  <p class="deposit-detail">ЛДВ: {{ props.tax.ldvEligibleClasses }} класса-кандидата × 3 млн ₽/год
    владения; право после 3 лет с покупки (до — 0 ₽, порог)</p>

  <details class="adv-subdetails">
    <summary>С 01.01.2027 — 363-ФЗ: основная база 13–22%</summary>
    <p class="field-hint">Проценты по вкладам — отдельная пассивная база 13/15%
      (порог 2,4 млн), расчёт ниже учитывает это.</p>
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
  </details>
</template>
