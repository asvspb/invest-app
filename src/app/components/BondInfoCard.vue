<script setup lang="ts">
import { computed } from "vue";
import type { BondIssDetails } from "@shared/types";

const props = defineProps<{
  bond: BondIssDetails;
  assetClassLabel: string;
  unsupported: boolean;
}>();

const offerTypeLabel = computed(() =>
  (props.bond.offerDate ? `Оферта (${props.bond.offerDate})` : "Нет"));
</script>

<template>
  <div class="card" style="padding: 0.75rem 1rem; margin-bottom: 0.75rem; font-size: 0.85rem;">
    <div><strong>Имя облигации:</strong> {{ props.bond.name || props.bond.shortName }}</div>
    <div><strong>Кредитный рейтинг:</strong> —</div>
    <div><strong>Тип облигации:</strong> {{ props.bond.bondType ?? "—" }}</div>
    <div><strong>Сектор:</strong> {{ props.assetClassLabel || "—" }}</div>
    <div><strong>Тип оферты:</strong> {{ offerTypeLabel }}</div>
    <p v-if="props.unsupported" class="form-error" role="alert" style="margin-top: 0.4rem;">
      Замещающая / валютная облигация: расчёт в рублёвом калькуляторе недоступен.
    </p>
  </div>
</template>
