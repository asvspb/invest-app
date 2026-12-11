<script setup lang="ts">
import { computed } from "vue";
import { formatDecimal } from "@shared/format";

interface LegendCandle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  /** undefined = the instrument has no volume data (indices). */
  volume?: number;
  /** Change to the previous bar, %; null for the first bar. */
  chgPct: number | null;
}

export interface LegendIndicator {
  label: string;
  /** null = no value on this bar (indicator warm-up). */
  value: number | null;
  color: string;
}

const props = defineProps<{
  ticker: string;
  loading: boolean;
  candle: LegendCandle | null;
  indicators: LegendIndicator[];
}>();

/** OHLC in display order; a label and its value never split across lines. */
const OHLC_KEYS = ["open", "high", "low", "close"] as const;
const OHLC_LABELS: Record<(typeof OHLC_KEYS)[number], string> = { open: "O", high: "H", low: "L", close: "C" };

const closeClass = computed((): string => {
  const chg = props.candle?.chgPct;
  return chg !== null && chg !== undefined && chg < 0 ? "num-neg" : "num-pos";
});

const COMPACT_STEPS = [
  { limit: 1e9, suffix: "B" },
  { limit: 1e6, suffix: "M" },
  { limit: 1e3, suffix: "K" },
];

/** Volume in K/M/B units; an empty string when there is nothing to show. */
function formatVolume(volume: number | undefined): string {
  if (volume === undefined || volume <= 0) return "";
  const step = COMPACT_STEPS.find((item) => volume >= item.limit);
  return step ? `${formatDecimal(volume / step.limit)}${step.suffix}` : String(volume);
}

// The sign is ours and the number is absolute — otherwise «−-14.58 %» (double minus).
function signedPct(value: number): string {
  return (value > 0 ? "+" : value < 0 ? "−" : "") + formatDecimal(Math.abs(value)) + " %";
}
</script>

<template>
  <div class="tv-legend" data-testid="chart-legend">
    <div class="tv-legend-plate">
      <span class="tv-legend-ticker">{{ ticker }}</span>
      <template v-if="candle">
          <span>{{ candle.date }}</span>
        <span v-for="key in OHLC_KEYS" :key="key" class="tv-legend-pair">
          <span class="tv-muted">{{ OHLC_LABELS[key] }}</span>
          <span :class="key === 'close' ? closeClass : ''">{{ formatDecimal(candle[key]) }}</span>
        </span>
        <span v-if="candle.chgPct !== null" :class="candle.chgPct < 0 ? 'num-neg' : 'num-pos'">
          {{ signedPct(candle.chgPct) }}</span>
        <span v-if="formatVolume(candle.volume)" class="tv-muted">V {{ formatVolume(candle.volume) }}</span>
      </template>
      <span v-else-if="loading">Загрузка котировок…</span>
    </div>
    <div v-if="indicators.length" class="tv-legend-plate">
      <span v-for="item in indicators" :key="item.label">
        <span :style="{ color: item.color }">{{ item.label }}</span>
        {{ item.value === null ? "—" : formatDecimal(item.value) }}</span>
    </div>
  </div>
</template>
