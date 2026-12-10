<script setup lang="ts">
import { computed } from "vue";
import { ASSET_CLASSES, ASSET_ORDER } from "@shared/advisor-portfolio";
import type { Allocation, AssetClassId } from "@shared/advisor-types";

const props = defineProps<{
  allocation: Allocation;
}>();

const R = 62;
const CIRC = 2 * Math.PI * R;

const totalPercent = computed(() =>
  ASSET_ORDER.reduce((acc, id) => acc + (props.allocation[id] ?? 0), 0),
);
const isBalanced = computed(() => Math.abs(totalPercent.value - 100) < 0.01);
const centerSub = computed(() =>
  isBalanced.value
    ? "сумма долей"
    : `${totalPercent.value > 100 ? "+" : ""}${(totalPercent.value - 100).toFixed(0)} п.п.`,
);

interface DonutSeg {
  id: AssetClassId;
  name: string;
  pct: number;
  dash: string;
  offset: number;
  color: string;
}

const segments = computed<DonutSeg[]>(() => {
  const out: DonutSeg[] = [];
  let cumulative = 0;
  for (let idx = 0; idx < ASSET_ORDER.length; idx += 1) {
    const id = ASSET_ORDER[idx];
    const share = props.allocation[id] ?? 0;
    if (share <= 0) continue;
    const len = (share / 100) * CIRC;
    out.push({
      id,
      name: ASSET_CLASSES[id].nameRu,
      pct: share,
      dash: `${len} ${CIRC - len}`,
      offset: -((cumulative / 100) * CIRC),
      color: `var(--color-series-${(idx % 7) + 1})`,
    });
    cumulative += share;
  }
  return out;
});
</script>

<template>
  <div class="adv-donut-row">
    <svg class="adv-donut" viewBox="0 0 160 160" role="img"
      :aria-label="`Распределение по классам активов, сумма ${totalPercent} %`">
      <circle cx="80" cy="80" :r="R" fill="none" stroke="var(--color-surface-hover)" stroke-width="26" />
      <circle v-for="seg in segments" :key="seg.id" cx="80" cy="80" :r="R" fill="none"
        :stroke="seg.color" stroke-width="26" :stroke-dasharray="seg.dash"
        :stroke-dashoffset="seg.offset" transform="rotate(-90 80 80)" />
      <text x="80" y="76" text-anchor="middle" class="adv-donut-total"
        :class="{ balanced: isBalanced, unbalanced: !isBalanced }">{{ totalPercent }} %</text>
      <text x="80" y="94" text-anchor="middle" class="adv-donut-sub">{{ centerSub }}</text>
    </svg>
    <ul class="adv-donut-legend" aria-label="Активные классы активов">
      <li v-for="seg in segments" :key="seg.id" class="adv-donut-item">
        <span class="adv-donut-dot" :style="{ background: seg.color }"></span>
        <span class="adv-donut-name">{{ seg.name }}</span>
        <span class="adv-donut-pct tabular-nums">{{ seg.pct }} %</span>
      </li>
      <li v-if="segments.length === 0" class="adv-donut-empty">Доли не заданы</li>
    </ul>
  </div>
</template>
