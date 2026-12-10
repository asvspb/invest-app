<script setup lang="ts">
import { formatNumber } from "@shared/format";
import type { AdvisorProjectionResult, AdvisorTaxResult, PortfolioSummary } from "@shared/advisor-types";

const props = defineProps<{
  summary: PortfolioSummary;
  tax: AdvisorTaxResult;
  projection?: AdvisorProjectionResult | null;
  /** TD-30 (часть B): внешний резерв вне советника — только отображение. */
  externalCushionRub?: number;
  /** Приватный профиль: опциональная подпись состава резерва (из env PROFILE_CUSHION_NOTE). */
  externalCushionNote?: string;
}>();
const rub = (v: number): string => formatNumber(v) + " ₽";
const pct = (v: number): string => v.toFixed(2);
</script>

<template>
  <div class="adv-kpi-grid">
    <div class="adv-kpi-card">
      <span class="adv-kpi-label">Доходность нетто</span>
      <span class="adv-kpi-value">{{ props.tax.netYieldPercent }} %</span>
      <span class="adv-kpi-sub adv-kpi-sub--wrap">
        реальная {{ props.tax.realNetYieldPercent }} %
        (π = {{ props.tax.inflationAssumptionPercent }} % [модель])</span>
      <span class="adv-kpi-sub">брутто {{ pct(props.summary.weightedYieldGross) }} %</span>
    </div>
    <div class="adv-kpi-card">
      <span class="adv-kpi-label">Доход в месяц (нетто)</span>
      <span class="adv-kpi-value">{{ rub(props.tax.netIncomeRub / 12) }}</span>
      <span class="adv-kpi-sub">после НДФЛ</span>
    </div>
    <div class="adv-kpi-card">
      <span class="adv-kpi-label">Капитал через 3 года</span>
      <span class="adv-kpi-value">{{ rub(props.projection?.point3y.finalCapitalRub ?? props.summary.futureCapital3y) }}</span>
      <template v-if="props.projection">
        <span class="adv-kpi-sub">
          CAGR {{ pct(props.projection.point3y.effectiveCagrPercent) }} %
          <template v-if="!props.projection.point3y.iisExempt"> · досрочно ИИС</template>
          <template v-if="props.projection.point3y.iisCapExceeded"> · лимит 30 млн</template>
        </span>
        <span v-if="props.projection.pointHorizon.years !== 3 && props.projection.pointHorizon.years !== 5" class="adv-kpi-sub">
          {{ props.projection.pointHorizon.years }} г.: {{ rub(props.projection.pointHorizon.finalCapitalRub) }}
          ({{ pct(props.projection.pointHorizon.effectiveCagrPercent) }} %<template v-if="!props.projection.pointHorizon.iisExempt">, досрочно ИИС</template><template v-if="props.projection.pointHorizon.iisCapExceeded">, лимит 30 млн</template>)
        </span>
        <span class="adv-kpi-sub">
          5 лет: {{ rub(props.projection.point5y.finalCapitalRub) }} ({{ pct(props.projection.point5y.effectiveCagrPercent) }} %<template v-if="!props.projection.point5y.iisExempt">, досрочно ИИС</template><template v-if="props.projection.point5y.iisCapExceeded">, лимит 30 млн</template>)
          <template v-if="props.projection.mode !== 'none'">
            · {{ props.projection.point5y.deltaVsNoReinvestRub >= 0 ? "+" : "" }}{{ rub(props.projection.point5y.deltaVsNoReinvestRub) }} к 0%
          </template>
        </span>
      </template>
      <span v-else class="adv-kpi-sub">через 5 лет: {{ rub(props.summary.futureCapital5y) }}</span>
    </div>
    <div class="adv-kpi-card">
      <span class="adv-kpi-label">Дюрация</span>
      <span class="adv-kpi-value">{{ props.summary.weightedDuration }} лет</span>
      <span class="adv-kpi-sub">гос-риск §13 ≈ {{ props.summary.stateExposurePercent }} %</span>
    </div>
  </div>
  <p v-if="props.projection" class="field-hint">{{ props.projection.maturityRolloverNoteRu }}</p>
  <p
    v-if="(props.externalCushionRub ?? 0) > 0 || props.externalCushionNote"
    class="adv-note-row"
  >
    Внешний резерв (вне советника): {{ rub(props.externalCushionRub ?? 0) }}<template v-if="props.externalCushionNote"> — {{ props.externalCushionNote }}</template>
  </p>
</template>
