<script setup lang="ts">
import { formatNumber } from "@shared/format";
import type { DepositComparison } from "@shared/advisor-types";

const props = defineProps<{ deposit: DepositComparison }>();
const rub = (v: number): string => formatNumber(v) + " ₽";
</script>

<template>
  <p :class="props.deposit.isDiaCompliant ? 'tax-info' : 'tax-highlight'">
    {{ props.deposit.depositCapitalRub === 0
      ? "Доля вкладов 0% — резерв во фондах денежного рынка"
      : props.deposit.isDiaCompliant
        ? `Вклады ${rub(props.deposit.depositCapitalRub)} — в пределах АСВ 1.4 млн ₽`
        : `Вклады ${rub(props.deposit.depositCapitalRub)} — ВНЕ лимита АСВ на ${rub(props.deposit.unprotectedRub)}!` }}
  </p>
  <p class="tax-info">Чистая ставка вклада (топ-APR): {{ props.deposit.netDepositYieldPercent }} %</p>
  <p class="tax-info">Чистая YTM ОФЗ: {{ props.deposit.netBondYieldPercent }} %</p>
  <p class="tax-highlight">Преимущество ОФЗ: {{ props.deposit.bondAdvantageBps }} б.п.</p>
  <ul v-if="props.deposit.trapsRu.length > 0" class="trap-list">
    <li v-for="(trap, i) in props.deposit.trapsRu" :key="i">{{ trap }}</li>
  </ul>
</template>
