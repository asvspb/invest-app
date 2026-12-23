<script setup lang="ts">
import { computed } from "vue";
import type { SyntheticStatsPayload } from "@shared/synthetic-series";

const props = defineProps<{
  stats: SyntheticStatsPayload;
}>();

const toneClass = computed((): string => {
  const r = props.stats.regime;
  if (r === "extreme_low" || r === "extreme_high") return "tv-syn-extreme";
  if (r === "low") return "tv-syn-low";
  if (r === "high") return "tv-syn-high";
  if (r === "normal") return "tv-syn-normal";
  return "tv-syn-muted";
});

const badgeText = computed((): string => {
  const s = props.stats;
  if (s.regime === "insufficient" || s.percentile === null) return s.regimeLabel;
  const pct = `P${Math.round(s.percentile)}`;
  const z = s.zScore === null ? "" : ` · ${s.zScore > 0 ? "+" : s.zScore < 0 ? "−" : ""}${Math.abs(s.zScore).toFixed(1)}σ`;
  const years = s.shortWindow ? `за ${s.windowYearsActual.toFixed(1)} г.` : "5 л.";
  return `${pct}${z} · ${s.regimeLabel} (${years})`;
});

const tooltipText = computed((): string => {
  const s = props.stats;
  const head = `${s.shortLabel}: ${s.formulaText} (${s.unitHint})`;
  const level = s.levelLabel ? `\nУровень: ${s.levelLabel}` : "";
  const sample = `Точек в окне: ${s.sampleCount} (${s.windowYearsActual.toFixed(1)} г.)`;
  return s.regimeNote ? `${head}${level}\n${s.regimeNote}\n${sample}` : `${head}${level}\n${sample}`;
});
</script>

<template>
  <span class="tv-syn-badge" :class="toneClass" :title="tooltipText">{{ badgeText }}</span>
</template>
