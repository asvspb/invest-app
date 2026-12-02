<script setup lang="ts">
import { formatNumber } from "@shared/format";
import type { StressScenarioResult } from "@shared/advisor-types";

const props = defineProps<{ stress: StressScenarioResult[] }>();
const rub = (v: number): string => formatNumber(v) + " ₽";
</script>

<template>
  <div class="stress-grid">
    <div v-for="r in props.stress" :key="r.scenario.id"
      class="stress-card" :class="r.violatesStop ? 'stress-bad' : 'stress-ok'">
      <div class="stress-title">{{ r.scenario.titleRu }}</div>
      <div class="stress-dd">{{ r.drawdownPercent > 0 ? "+" : "" }}{{ r.drawdownPercent }}%</div>
      <div class="stress-rub">{{ rub(r.drawdownRub) }}</div>
      <div class="stress-desc">{{ r.scenario.descRu }}</div>
    </div>
  </div>
</template>
