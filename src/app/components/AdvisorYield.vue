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
  <h4 class="adv-kv-head">Потолок доходности (§6)</h4>
  <dl class="adv-kv-list">
    <div class="adv-kv-row">
      <dt>Честный потолок внутри стопа</dt>
      <dd>{{ props.ceiling.honestCeilingGrossPercent }} % брутто</dd>
    </div>
    <div class="adv-kv-row">
      <dt>Запрос доходности</dt>
      <dd :class="props.ceiling.isContradictingStop ? 'adv-kv-danger' : 'adv-kv-ok'">
        {{ props.ceiling.isContradictingStop ? "⚠ ПРОТИВОРЕЧИТ" : "✓ совместимо" }} —
        запрошено {{ props.ceiling.requestedYieldPercent }}% против стопа
        {{ props.inputs.stopPercent }}%
      </dd>
    </div>
    <div class="adv-kv-row">
      <dt>Плечо 1.4× (фондирование {{ props.ceiling.leverageFundingPercent }}%)</dt>
      <dd :class="props.ceiling.leverageBreachesStop ? 'adv-kv-danger' : 'adv-kv-ok'">
        {{ props.ceiling.leverageGrossPercent }} % брутто, стресс
        {{ props.ceiling.leverageWorstStressPercent }}% —
        {{ props.ceiling.leverageBreachesStop ? "пробой стопа" : "в пределах стопа" }}</dd>
    </div>
  </dl>
  <h4 class="adv-kv-head">Цель {{ rub(props.reframing.targetCapitalRub) }} за
    {{ props.inputs.horizonYears }} лет</h4>
  <dl class="adv-kv-list">
    <div class="adv-kv-row">
      <dt>Даёт только доходность</dt>
      <dd>{{ rub(props.reframing.yieldOnlyCapitalRub) }}</dd>
    </div>
    <div class="adv-kv-row">
      <dt>Дефицит</dt>
      <dd>{{ rub(props.reframing.deficitRub) }}</dd>
    </div>
    <div class="adv-kv-row adv-kv-accent">
      <dt>Нужно пополнять</dt>
      <dd>{{ rub(props.reframing.requiredAnnualContributionRub) }}/год — без роста риска</dd>
    </div>
  </dl>
</template>
