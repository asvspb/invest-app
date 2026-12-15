<script setup lang="ts">
import { formatNumber } from "@shared/format";
import { ADVISOR_STRESS_SHOWCASE_NOTE_RU } from "@shared/advisor-stress";
import type { StressScenarioResult } from "@shared/advisor-types";

const props = defineProps<{ stress: StressScenarioResult[] }>();
const rub = (v: number): string => formatNumber(v) + " ₽";
</script>

<template>
  <div class="stress-grid">
    <p class="stress-note">{{ ADVISOR_STRESS_SHOWCASE_NOTE_RU }}</p>
    <div v-for="r in props.stress" :key="r.scenario.id"
      class="stress-card" :class="r.violatesStop ? 'stress-bad' : 'stress-ok'">
      <div class="stress-head">
        <span class="stress-title">{{ r.scenario.titleRu }}</span>
        <span class="stress-flag">{{ r.violatesStop ? "Пробой стопа" : "В стопе" }}</span>
      </div>
      <div class="stress-dd">{{ r.drawdownPercent > 0 ? "+" : "" }}{{ r.drawdownPercent }}%</div>
      <div class="stress-rub">{{ rub(r.drawdownRub) }}</div>
      <div class="stress-desc">{{ r.scenario.descRu }}</div>
    </div>
  </div>
</template>
