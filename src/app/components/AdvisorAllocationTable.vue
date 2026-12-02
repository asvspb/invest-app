<script setup lang="ts">
import { formatNumber } from "@shared/format";
import { ASSET_CLASSES } from "@shared/advisor-portfolio";
import type { Allocation, AssetClassId } from "@shared/advisor-types";

const props = defineProps<{ allocation: Allocation; capitalRub: number }>();
const emit = defineEmits<{ share: [id: AssetClassId, value: number] }>();

const ids = Object.keys(ASSET_CLASSES) as AssetClassId[];
const rub = (v: number): string => formatNumber(v) + " ₽";
const onChange = (id: AssetClassId, event: Event): void => {
  const value = Number((event.target as HTMLInputElement).value);
  emit("share", id, Number.isNaN(value) ? 0 : value);
};
</script>

<template>
  <table class="adv-table">
    <thead>
      <tr>
        <th>Класс активов</th>
        <th>Доля %</th>
        <th>₽</th>
        <th>Доходность</th>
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
        <td class="alloc-tag">[{{ ASSET_CLASSES[id].sourceTag }}] {{ ASSET_CLASSES[id].yieldGrossPercent }}%</td>
      </tr>
    </tbody>
  </table>
</template>
