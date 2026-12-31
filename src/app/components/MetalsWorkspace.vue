<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { consumeTabSubtab } from "../../ui/tabs";
import MetalsCalculator from "./MetalsCalculator.vue";
import GliPanel from "./GliPanel.vue";

import { GLI_UI_TEXT } from "../../shared/gli-view-model";

const UI_TEXT = {
  calculator: GLI_UI_TEXT.metalsCalcSegment,
  gli: GLI_UI_TEXT.metalsGliSegment,
  groupLabel: GLI_UI_TEXT.groupLabel,
} as const;

type MetalsSubTab = "calculator" | "gli";

const activeSubTab = ref<MetalsSubTab>(consumeTabSubtab("metals") === "gli" ? "gli" : "calculator");

function selectSubTab(tab: MetalsSubTab): void { activeSubTab.value = tab; }

function onTabChanged(event: Event): void {
  const detail = (event as CustomEvent<{ tab?: string; subtab?: string }>).detail;
  if (detail?.tab === "metals" && (detail.subtab === "gli" || detail.subtab === "calculator")) {
    activeSubTab.value = detail.subtab;
  }
}

onMounted(() => { document.addEventListener("tab:changed", onTabChanged); });
onUnmounted(() => { document.removeEventListener("tab:changed", onTabChanged); });
</script>

<template>
  <div class="metals-workspace">
    <div class="market-subnav">
      <div class="data-seg-group" role="tablist" :aria-label="UI_TEXT.groupLabel">
        <button type="button" role="tab" class="data-seg-btn"
          :class="{ 'data-seg-active': activeSubTab === 'calculator' }"
          :aria-selected="activeSubTab === 'calculator'" @click="selectSubTab('calculator')">{{ UI_TEXT.calculator }}</button>
        <button type="button" role="tab" class="data-seg-btn"
          :class="{ 'data-seg-active': activeSubTab === 'gli' }"
          :aria-selected="activeSubTab === 'gli'" @click="selectSubTab('gli')">{{ UI_TEXT.gli }}</button>
      </div>
    </div>
    <KeepAlive>
      <MetalsCalculator v-if="activeSubTab === 'calculator'" />
      <GliPanel v-else />
    </KeepAlive>
  </div>
</template>

<style scoped>
.market-subnav { display: flex; justify-content: flex-start; margin-bottom: 0.75rem; }
</style>
