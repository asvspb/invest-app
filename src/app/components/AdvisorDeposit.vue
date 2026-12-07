<script setup lang="ts">
import { computed } from "vue";
import { formatNumber } from "@shared/format";
import type { DepositComparison } from "@shared/advisor-types";

const props = defineProps<{ deposit: DepositComparison }>();
const rub = (v: number): string => formatNumber(v) + " ₽";
const asvStatus = computed(() => {
  if (props.deposit.depositCapitalRub === 0) {
    return { cls: "adv-asv-neutral", text: "Доля вкладов 0% — резерв во фондах денежного рынка" };
  }
  return props.deposit.isDiaCompliant
    ? { cls: "adv-asv-ok", text: `✓ Вклады ${rub(props.deposit.depositCapitalRub)} — в пределах АСВ 1.4 млн ₽` }
    : { cls: "adv-asv-bad", text: `⚠ Вклады ${rub(props.deposit.depositCapitalRub)} — ВНЕ лимита АСВ на ${rub(props.deposit.unprotectedRub)}!` };
});
</script>

<template>
  <p class="adv-asv" :class="asvStatus.cls">{{ asvStatus.text }}</p>
  <dl class="adv-kv-list">
    <div class="adv-kv-row">
      <dt>Чистая ставка вклада (топ-APR)</dt>
      <dd>{{ props.deposit.netDepositYieldPercent }} %</dd>
    </div>
    <div class="adv-kv-row">
      <dt>Чистая YTM ОФЗ</dt>
      <dd>{{ props.deposit.netBondYieldPercent }} %</dd>
    </div>
    <div class="adv-kv-row adv-kv-accent">
      <dt>Преимущество ОФЗ</dt>
      <dd>{{ props.deposit.bondAdvantageBps }} б.п.</dd>
    </div>
  </dl>
  <ul v-if="props.deposit.trapsRu.length > 0" class="trap-list">
    <li v-for="(trap, i) in props.deposit.trapsRu" :key="i">{{ trap }}</li>
  </ul>
</template>
