<script setup lang="ts">
import { computed } from "vue";
import type { BacktestEquityPoint } from "@shared/chart-backtest-types";

const props = defineProps<{ curve: BacktestEquityPoint[]; splitDate: string | null }>();

const WIDTH = 560;
const HEIGHT = 150;
const PAD = 4;

const bounds = computed(() => {
  const values: number[] = [];
  for (const p of props.curve) {
    values.push(p.strategyPct, p.buyHoldPct);
  }
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  return { min: min === max ? min - 1 : min, max: max === min ? max + 1 : max };
});

function toX(index: number): number {
  const n = Math.max(props.curve.length - 1, 1);
  return PAD + (index / n) * (WIDTH - 2 * PAD);
}

function toY(value: number): number {
  const { min, max } = bounds.value;
  return HEIGHT - PAD - ((value - min) / (max - min)) * (HEIGHT - 2 * PAD);
}

const strategyPath = computed(() => props.curve.map((p, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(p.strategyPct).toFixed(1)}`).join(" "));
const buyHoldPath = computed(() => props.curve.map((p, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(p.buyHoldPct).toFixed(1)}`).join(" "));

/** Полупрозрачная зона просадки: peak-to-curve. */
const drawdownArea = computed(() => {
  let peak = -Infinity;
  const pts: Array<[number, number]> = [];
  props.curve.forEach((p, i) => {
    peak = Math.max(peak, p.strategyPct);
    pts.push([toX(i), toY(peak)]);
  });
  let path = "";
  props.curve.forEach((_, i) => {
    path += `${i === 0 ? "M" : "L"}${pts[i]![0].toFixed(1)},${pts[i]![1].toFixed(1)}`;
  });
  for (let i = props.curve.length - 1; i >= 0; i -= 1) {
    path += `L${toX(i).toFixed(1)},${toY(props.curve[i]!.strategyPct).toFixed(1)}`;
  }
  return path + "Z";
});

const splitX = computed((): number | null => {
  if (props.splitDate === null) return null;
  const idx = props.curve.findIndex((p) => p.date >= props.splitDate!);
  return idx > 0 ? toX(idx) : null;
});
</script>

<template>
  <svg :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" class="tv-bt-svg" role="img" aria-label="Кривая капитала: стратегия против Buy &amp; Hold">
    <path :d="drawdownArea" fill="var(--color-danger)" opacity="0.12" />
    <line :x1="PAD" :x2="WIDTH - PAD" :y1="toY(0)" :y2="toY(0)" stroke="var(--color-divider)" stroke-width="1" />
    <line v-if="splitX !== null" :x1="splitX" :x2="splitX" :y1="PAD" :y2="HEIGHT - PAD"
      stroke="var(--color-text-muted)" stroke-dasharray="4 4" stroke-width="1" />
    <text v-if="splitX !== null" :x="splitX + 4" :y="PAD + 10" class="tv-bt-svg-label">OOS 30%</text>
    <path :d="buyHoldPath" fill="none" stroke="var(--color-text-muted)" stroke-width="1" stroke-dasharray="3 3" />
    <path :d="strategyPath" fill="none" stroke="var(--color-primary)" stroke-width="1.5" />
  </svg>
</template>
