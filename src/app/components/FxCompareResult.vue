<script setup lang="ts">
import { computed } from "vue";
import { formatDecimal, formatNumber, formatRate } from "@shared/format";
import type { FxChannelsResult } from "@shared/types";
import CompareBars, { type CompareBarItem } from "./ui/CompareBars.vue";

const props = defineProps<{ result: FxChannelsResult }>();

const money = (value: number): string => formatNumber(value) + " ₽";
const pct = (value: number): string => formatDecimal(value) + " %";
const growth = (value: number): string => (value >= 0 ? "+" : "") + formatDecimal(value) + " %";

const bankBetter = computed(() => props.result.bank.net < props.result.exchange.net);
const equal = computed(() => props.result.better === "equal");

const bars = computed<CompareBarItem[]>(() => [
  {
    id: "bank",
    label: "Банк",
    value: props.result.bank.proceeds,
    formattedValue: money(props.result.bank.proceeds),
    highlight: !equal.value && bankBetter.value,
    badge: !equal.value && bankBetter.value ? "выгоднее" : undefined,
  },
  {
    id: "exchange",
    label: "Биржа",
    value: props.result.exchange.proceeds,
    formattedValue: money(props.result.exchange.proceeds),
    highlight: !equal.value && !bankBetter.value,
    badge: !equal.value && !bankBetter.value ? "выгоднее" : undefined,
  },
]);

const betterText = computed(() => {
  const r = props.result;
  if (r.better === "equal") return "Одинаково";
  const label = r.better === "bank" ? "Банк" : "Биржа";
  return `${label}, экономия ≈ ${formatNumber(r.savingsRub)} ₽`;
});
</script>

<template>
  <div class="result">
    <div class="calc-hero">
      <span class="calc-hero-label">Выгода биржи</span>
      <span class="calc-hero-value"
        :class="props.result.better === 'exchange' ? 'profit-positive' : ''">
        {{ props.result.better === "exchange"
          ? `+${money(props.result.savingsRub)}` : betterText }}
      </span>
    </div>

    <CompareBars :items="bars" title="На руках после обратной продажи" />

    <div class="table-scroll">
      <table class="fx-table">
        <thead>
          <tr>
            <th>Канал</th>
            <th>Покупка</th>
            <th>Продажа</th>
            <th>Издержки</th>
            <th>На руках</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Банк</td>
            <td>{{ formatRate(props.result.bank.buyPrice) }}</td>
            <td>{{ formatRate(props.result.bank.sellPrice) }}</td>
            <td>{{ money(Math.abs(props.result.bank.net)) }}
              <span class="spread-pct">{{ pct(props.result.bank.costPercent) }}</span></td>
            <td>{{ money(props.result.bank.proceeds) }}</td>
          </tr>
          <tr>
            <td>Биржа</td>
            <td>{{ formatRate(props.result.exchange.buyPrice) }}</td>
            <td>{{ formatRate(props.result.exchange.sellPrice) }}</td>
            <td>{{ money(Math.abs(props.result.exchange.net)) }}
              <span class="spread-pct">{{ pct(props.result.exchange.costPercent) }}</span></td>
            <td>{{ money(props.result.exchange.proceeds) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p>Выгоднее: <span>{{ betterText }}</span></p>
    <p>Требуемый рост курса:
      <span>{{ growth(props.result.bank.breakEvenGrowthPercent) }} до
        {{ formatRate(props.result.bank.breakEvenPrice) }} ₽/ед. (банк) ·
        {{ growth(props.result.exchange.breakEvenGrowthPercent) }} до
        {{ formatRate(props.result.exchange.breakEvenPrice) }} ₽/ед. (биржа)</span></p>
    <p class="field-hint">Налог не учитывается: он платится с прибыли и точку нуля не
      двигает (кроме случая без документов — вычет 250 000 ₽).</p>
  </div>
</template>
