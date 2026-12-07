<script setup lang="ts">
import { computed } from "vue";
import { formatNumber } from "@shared/format";
import { ASSET_CLASSES } from "@shared/advisor-portfolio";
import type { MuByClass } from "@shared/portfolio-mu";
import type { Allocation, AssetClassId } from "@shared/advisor-types";
import StackedBar, { type StackedBarSegment } from "./ui/StackedBar.vue";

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

/** Визуализация целевых долей по 7 классам активов (Stage 5B). */
const segments = computed<StackedBarSegment[]>(() =>
  ids.map((id) => ({
    id,
    label: ASSET_CLASSES[id].nameRu,
    value: props.allocation[id] ?? 0,
    formattedValue: `${pct(props.allocation[id] ?? 0)} % · ${rub((props.capitalRub * (props.allocation[id] ?? 0)) / 100)}`,
  })),
);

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
  <StackedBar :segments="segments" title="Распределение по классам активов" />
  <div class="table-scroll">
    <table class="adv-table">
      <thead>
        <tr>
          <th>Класс активов</th>
          <th>Доля %</th>
          <th>₽</th>
          <th>Доходность μ(H)</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="id in ids" :key="id">
          <td :title="`${ASSET_CLASSES[id].roleRu} [${ASSET_CLASSES[id].sourceTag}]`">
            {{ ASSET_CLASSES[id].nameRu }}
          </td>
          <td>
            <input type="number" class="share-input" min="0" max="100" step="1"
              :aria-label="`Доля % — ${ASSET_CLASSES[id].nameRu}`"
              :value="props.allocation[id] ?? 0" @change="onChange(id, $event)">
          </td>
          <td class="alloc-rub">{{ rub((props.capitalRub * (props.allocation[id] ?? 0)) / 100) }}</td>
          <td class="alloc-tag" :title="props.mu[id].formulaRu">
            <span class="alloc-tag-label">{{ tag(id) }}</span>
            {{ pct(props.mu[id].muGross) }}% / {{ pct(props.mu[id].muNet) }}%
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
