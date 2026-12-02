<script setup lang="ts">
import { formatNumber } from "@shared/format";
import type { AdvisorInputs, ReframingResult, YieldCeilingResult } from "@shared/advisor-types";

const props = defineProps<{
  ceiling: YieldCeilingResult;
  reframing: ReframingResult;
  inputs: AdvisorInputs;
}>();
const rub = (v: number): string => formatNumber(v) + " ₽";
</script>

<template>
  <p class="deposit-highlight">Честный потолок внутри стопа:
    {{ props.ceiling.honestCeilingGrossPercent }} % брутто</p>
  <p :class="props.ceiling.isContradictingStop ? 'tax-highlight' : 'tax-info'">
    Запрошено {{ props.ceiling.requestedYieldPercent }}% —
    {{ props.ceiling.isContradictingStop
      ? `ПРОТИВОРЕЧИТ стопу ${props.inputs.stopPercent}% (§6)`
      : "совместимо со стопом" }}
  </p>
  <p class="tax-info">Плечо 1.4× (фондирование {{ props.ceiling.leverageFundingPercent }}%):
    {{ props.ceiling.leverageGrossPercent }} % брутто, но стресс
    {{ props.ceiling.leverageWorstStressPercent }}% — пробой стопа</p>
  <hr>
  <p class="deposit-title">Цель {{ rub(props.reframing.targetCapitalRub) }} за
    {{ props.inputs.horizonYears }} лет:</p>
  <p class="tax-info">Даёт только доходность: {{ rub(props.reframing.yieldOnlyCapitalRub) }}</p>
  <p class="tax-info">Дефицит: {{ rub(props.reframing.deficitRub) }}</p>
  <p class="deposit-highlight">Нужно пополнять:
    {{ rub(props.reframing.requiredAnnualContributionRub) }}/год — без роста риска</p>
</template>
