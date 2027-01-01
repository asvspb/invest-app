<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { consumeTabSubtab } from "../../ui/tabs";
import MarketDashboard from "./MarketDashboard.vue";
import RmliPanel from "./RmliPanel.vue";
import GliPanel from "./GliPanel.vue";
import { GLI_UI_TEXT } from "../../shared/gli-view-model";

const UI_TEXT = {
  overview: "Обзор рынка",
  rmli: "Прогноз RMLI (1–6М)",
  gli: GLI_UI_TEXT.metalsGliSegment,
  groupLabel: "Режим раздела рынка",
} as const;

type MarketSubTab = "overview" | "rmli" | "gli";

function initialSubTab(): MarketSubTab {
  const s = consumeTabSubtab("market");
  return s === "rmli" || s === "gli" ? s : "overview";
}

const activeSubTab = ref<MarketSubTab>(initialSubTab());

function selectSubTab(tab: MarketSubTab): void { activeSubTab.value = tab; }

function onTabChanged(event: Event): void {
  const detail = (event as CustomEvent<{ tab?: string; subtab?: string }>).detail;
  if (detail?.tab === "market" && (detail.subtab === "rmli" || detail.subtab === "gli" || detail.subtab === "overview")) {
    activeSubTab.value = detail.subtab;
  }
}

onMounted(() => { document.addEventListener("tab:changed", onTabChanged); });
onUnmounted(() => { document.removeEventListener("tab:changed", onTabChanged); });
</script>

<template>
  <div class="market-workspace">
    <div class="market-subnav">
      <div class="data-seg-group" role="tablist" :aria-label="UI_TEXT.groupLabel">
        <button type="button" role="tab" class="data-seg-btn"
          :class="{ 'data-seg-active': activeSubTab === 'overview' }"
          :aria-selected="activeSubTab === 'overview'" @click="selectSubTab('overview')">{{ UI_TEXT.overview }}</button>
        <button type="button" role="tab" class="data-seg-btn"
          :class="{ 'data-seg-active': activeSubTab === 'rmli' }"
          :aria-selected="activeSubTab === 'rmli'" @click="selectSubTab('rmli')">{{ UI_TEXT.rmli }}</button>
        <button type="button" role="tab" class="data-seg-btn"
          :class="{ 'data-seg-active': activeSubTab === 'gli' }"
          :aria-selected="activeSubTab === 'gli'" @click="selectSubTab('gli')">{{ UI_TEXT.gli }}</button>
      </div>
    </div>
    <KeepAlive>
      <MarketDashboard v-if="activeSubTab === 'overview'" />
      <RmliPanel v-else-if="activeSubTab === 'rmli'" />
      <GliPanel v-else />
    </KeepAlive>
  </div>
</template>

<style scoped>
.market-subnav { display: flex; justify-content: flex-start; margin-bottom: 0.75rem; }
</style>
