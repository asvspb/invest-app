<script setup lang="ts">
import { computed } from "vue";
import { formatNumber } from "@shared/format";
import { ASSET_CLASSES } from "@shared/advisor-portfolio";
import type { MuByClass } from "@shared/portfolio-mu";
import type { Allocation, AssetClassId } from "@shared/advisor-types";

const props = defineProps<{ allocation: Allocation; capitalRub: number; mu: MuByClass }>();
const emit = defineEmits<{ share: [id: AssetClassId, value: number] }>();

const ids = Object.keys(ASSET_CLASSES) as AssetClassId[];
const rub = (v: number): string => formatNumber(v) + " ₽";
const pct = (v: number): string => (v * 100).toFixed(2);
const tag = (id: AssetClassId): string => (props.mu[id].provenance === "fact" ? "факт" : "модель");
const onChange = (id: AssetClassId, event: Event): void => {
  const value = Number((event.target as HTMLInputElement).value);
  emit("share", id, Number.isNaN(value) ? 0 : value);
};

/** Полоса целостности суммы долей: Σ≠100% видна сразу, не только внизу аудита §17. */
const totalPercent = computed(() =>
  ids.reduce((acc, id) => acc + (props.allocation[id] ?? 0), 0),
);
const isBalanced = computed(() => Math.abs(totalPercent.value - 100) < 0.01);
const totalRub = computed(() => Math.round((props.capitalRub * totalPercent.value) / 100));
const fillWidth = computed(() =>
  `${Math.min(100, Math.max(0, totalPercent.value))}%`,
);
const deltaText = computed(() =>
  isBalanced.value
    ? ""
    : `нужно 100 % · ${totalPercent.value > 100 ? "+" : ""}${(totalPercent.value - 100).toFixed(0)} п.п.`,
);
</script>

<template>
  <div class="adv-alloc-sum" :class="{ balanced: isBalanced }">
    <div class="adv-sum-row">
      <span>Сумма долей: <strong>{{ totalPercent }} %</strong>
        <span v-if="deltaText" class="adv-sum-delta">{{ deltaText }}</span>
      </span>
      <span class="adv-sum-rub">{{ rub(totalRub) }}</span>
    </div>
    <div class="adv-sum-track">
      <div class="adv-sum-fill" :style="{ width: fillWidth }"></div>
    </div>
  </div>
  <div class="adv-share-list">
      <div v-for="id in ids" :key="id" class="adv-share-row"
        :class="{ 'adv-share-zero': (props.allocation[id] ?? 0) <= 0 }">
        <span class="adv-share-dot" :title="`${ASSET_CLASSES[id].roleRu} [${ASSET_CLASSES[id].sourceTag}]`"></span>
        <div class="adv-share-name">
          {{ ASSET_CLASSES[id].nameRu }}
          <small class="adv-share-mu" :title="props.mu[id].formulaRu">
            {{ tag(id) }} {{ pct(props.mu[id].muNet) }} %
          </small>
        </div>
        <input type="number" class="share-input" min="0" max="100" step="1"
          :aria-label="`Доля % — ${ASSET_CLASSES[id].nameRu}`"
          :value="props.allocation[id] ?? 0" @change="onChange(id, $event)">
        <span class="adv-share-rub tabular-nums">{{ rub((props.capitalRub * (props.allocation[id] ?? 0)) / 100) }}</span>
      </div>
  </div>
</template>
