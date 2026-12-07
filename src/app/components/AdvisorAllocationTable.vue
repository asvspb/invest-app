<script setup lang="ts">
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
</script>

<template>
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
            :value="props.allocation[id] ?? 0" @change="onChange(id, $event)">
        </td>
        <td class="alloc-rub">{{ rub((props.capitalRub * (props.allocation[id] ?? 0)) / 100) }}</td>
        <td class="alloc-tag" :title="props.mu[id].formulaRu">
          [{{ tag(id) }}] {{ pct(props.mu[id].muGross) }}% ({{ pct(props.mu[id].muNet) }}% нетто)
        </td>
      </tr>
    </tbody>
  </table>
    </div>
</template>
