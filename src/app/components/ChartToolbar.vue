<script setup lang="ts">
import { ref } from "vue";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import {
  CHART_TICKER_GROUPS,
  CHART_TIMEFRAME_OPTIONS,
  normalizeCustomTicker,
} from "./chart-tickers";

defineProps<{
  ticker: string;
  tf: ChartTimeframe;
  showSma50: boolean;
  showSma200: boolean;
  showEma20: boolean;
  showObv: boolean;
  loading: boolean;
  source: string;
  cached: boolean;
  stale: boolean;
}>();

const emit = defineEmits<{
  "update:ticker": [value: string];
  "update:tf": [value: ChartTimeframe];
  "update:showSma50": [value: boolean];
  "update:showSma200": [value: boolean];
  "update:showEma20": [value: boolean];
  "update:showObv": [value: boolean];
  refresh: [];
}>();

const custom = ref("");
const customError = ref("");

const SOURCE_LABELS: Record<string, string> = {
  stooq: "Stooq",
  yahoo: "Yahoo Finance",
  moex_iss: "MOEX ISS",
};

function sourceText(source: string, cached: boolean): string {
  const name = SOURCE_LABELS[source] ?? source;
  if (!name) return "";
  return `Источник: ${name}${cached ? " · из кеша" : ""}`;
}

function submitCustom(): void {
  const value = normalizeCustomTicker(custom.value);
  if (!value) {
    customError.value = "формат: SECID.TQBR, например SBER.TQBR";
    return;
  }
  customError.value = "";
  emit("update:ticker", value);
}
</script>

<template>
  <div class="chart-toolbar">
    <div class="data-actions">
      <select class="form-select chart-ticker" :value="ticker" aria-label="Инструмент"
        @change="emit('update:ticker', ($event.target as HTMLSelectElement).value)">
        <optgroup v-for="group in CHART_TICKER_GROUPS" :key="group.label" :label="group.label">
          <option v-for="item in group.items" :key="item.value" :value="item.value">{{ item.label }}</option>
        </optgroup>
        <option v-if="!CHART_TICKER_GROUPS.some((g) => g.items.some((i) => i.value === ticker))"
          :value="ticker">{{ ticker }}</option>
      </select>
      <form class="chart-custom" @submit.prevent="submitCustom">
        <input class="form-control chart-custom-input" v-model="custom" spellcheck="false"
          placeholder="SBER.TQBR" aria-label="Своя акция MOEX" @input="customError = ''" />
        <button type="submit" class="btn btn-secondary btn-sm">Открыть</button>
      </form>
    </div>

    <div class="data-actions">
      <div class="data-seg-group" role="group" aria-label="Период свечей">
        <button v-for="option in CHART_TIMEFRAME_OPTIONS" :key="option.value" type="button"
          class="data-seg-btn" :class="{ 'data-seg-active': tf === option.value }"
          :aria-pressed="tf === option.value" @click="emit('update:tf', option.value)">
          {{ option.label }}</button>
      </div>
      <div class="data-seg-group" role="group" aria-label="Индикаторы">
        <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': showEma20 }"
          :aria-pressed="showEma20" @click="emit('update:showEma20', !showEma20)">EMA 20</button>
        <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': showSma50 }"
          :aria-pressed="showSma50" @click="emit('update:showSma50', !showSma50)">SMA 50</button>
        <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': showSma200 }"
          :aria-pressed="showSma200" @click="emit('update:showSma200', !showSma200)">SMA 200</button>
        <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': showObv }"
          :aria-pressed="showObv" @click="emit('update:showObv', !showObv)">OBV</button>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" :disabled="loading" @click="emit('refresh')">
        Обновить</button>
    </div>

    <p v-if="customError" class="form-error chart-custom-error" role="alert">{{ customError }}</p>
    <p v-if="sourceText(source, cached)" class="chart-source" data-testid="chart-source">
      {{ sourceText(source, cached) }}
      <span v-if="stale" class="chart-stale-badge" title="Провайдер недоступен — показан кеш">устарело</span>
    </p>
  </div>
</template>
