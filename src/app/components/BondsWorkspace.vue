<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { consumeTabSubtab } from "../../ui/tabs";
import { useBondLadderStore } from "../bond-ladder-store";
import BondCalculator from "./BondCalculator.vue";
import BondLadder from "./BondLadder.vue";

const UI_TEXT = {
  calc: "Калькулятор",
  ladder: "Лестница",
  groupLabel: "Режим раздела облигаций",
} as const;

type BondsSubTab = "calc" | "ladder";

const { manualRungs } = useBondLadderStore();
const activeSubTab = ref<BondsSubTab>(consumeTabSubtab("bonds") === "ladder" ? "ladder" : "calc");

function selectSubTab(tab: BondsSubTab): void { activeSubTab.value = tab; }

function onTabChanged(event: Event): void {
  const detail = (event as CustomEvent<{ tab?: string; subtab?: string }>).detail;
  if (detail?.tab === "bonds" && detail.subtab === "ladder") activeSubTab.value = "ladder";
}

onMounted(() => { document.addEventListener("tab:changed", onTabChanged); });
onUnmounted(() => { document.removeEventListener("tab:changed", onTabChanged); });
</script>

<template>
  <div class="bonds-workspace">
    <div class="bonds-subnav">
      <div class="data-seg-group" role="tablist" :aria-label="UI_TEXT.groupLabel">
        <button type="button" role="tab" class="data-seg-btn" :class="{ 'data-seg-active': activeSubTab === 'calc' }"
          :aria-selected="activeSubTab === 'calc'" @click="selectSubTab('calc')">{{ UI_TEXT.calc }}</button>
        <button type="button" role="tab" class="data-seg-btn" :class="{ 'data-seg-active': activeSubTab === 'ladder' }"
          :aria-selected="activeSubTab === 'ladder'" @click="selectSubTab('ladder')">
          {{ UI_TEXT.ladder }}<template v-if="manualRungs.length > 0"> ({{ manualRungs.length }})</template>
        </button>
      </div>
    </div>
    <KeepAlive>
      <BondCalculator v-if="activeSubTab === 'calc'" @open-ladder="selectSubTab('ladder')" />
      <BondLadder v-else />
    </KeepAlive>
  </div>
</template>

<style scoped>
.bonds-subnav { display: flex; justify-content: flex-start; margin-bottom: 0.75rem; }
</style>
