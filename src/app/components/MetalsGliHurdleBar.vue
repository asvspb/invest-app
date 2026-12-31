<script setup lang="ts">
import { computed, onMounted } from "vue";
import type { MetalsChannelsResult } from "@shared/metals-channels";
import {
  evaluateChannelHurdles, GLI_HURDLE_CHANNEL_NAMES_RU,
  type GliChannelHurdleInput,
} from "@shared/gli-rub-bridge";
import { GLI_RUB_BRIDGE_TEXT } from "@shared/gli-view-model";
import { activateTab } from "../../ui/tabs";
import { useGliRubBridge } from "./useGliRubBridge";

const props = defineProps<{ channels: MetalsChannelsResult }>();
const { bridge, loading, error, loadBridge } = useGliRubBridge();
onMounted(() => { void loadBridge(false); });

// Живые пороги пользователя (спреды/комиссии из калькулятора) поверх модели GLI.
const hurdleInputs = computed<GliChannelHurdleInput[]>(() => props.channels.channels.map((c) => ({
  id: c.channel,
  name: GLI_HURDLE_CHANNEL_NAMES_RU[c.channel] ?? c.channel,
  breakEvenPct: c.breakEvenGrowthPercent,
})));
const horizons = computed(() => [20, 63].map((days) => {
  const h = bridge.value?.horizons.find((x) => x.horizonDays === days) ?? null;
  const evals = h ? evaluateChannelHurdles(h.xauRubReturnPct, hurdleInputs.value) : [];
  return {
    days,
    move: h?.xauRubReturnPct ?? null,
    covers: evals.filter((e) => e.status === "covers").length,
    total: evals.length,
  };
}));

function summary(it: { days: number; move: number | null; covers: number; total: number }): string {
  if (it.move === null) return `${it.days} дн.: ${GLI_RUB_BRIDGE_TEXT.hurdleBarAbstain}`;
  if (it.move < 0) return `${it.days} дн.: ${GLI_RUB_BRIDGE_TEXT.hurdleBarDownside}`;
  return `${it.days} дн.: ${it.covers}/${it.total} ${GLI_RUB_BRIDGE_TEXT.hurdleBarCovers} (${it.move.toFixed(1)}%)`;
}
function openGli(): void { activateTab("gli"); }
</script>

<template>
  <div class="metals-gli-hurdle" role="note">
    <div v-if="loading && !bridge" class="metals-gli-line">{{ GLI_RUB_BRIDGE_TEXT.hurdleBarLoading }}</div>
    <div v-else-if="error && !bridge" class="metals-gli-line">{{ GLI_RUB_BRIDGE_TEXT.hurdleBarFallback }}</div>
    <template v-else>
      <div v-for="it in horizons" :key="it.days" class="metals-gli-line">{{ summary(it) }}</div>
      <button type="button" class="metals-gli-open" @click="openGli">{{ GLI_RUB_BRIDGE_TEXT.openGli }}</button>
    </template>
  </div>
</template>
