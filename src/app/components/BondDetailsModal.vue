<script setup lang="ts">
import { formatDecimal } from "@shared/format";
import { BOND_FX_UI_TEXT } from "@shared/bond-fx";
import AppModal from "./ui/AppModal.vue";
import type { BondDetailRow } from "./bond-detail-rows";

const props = defineProps<{
  open: boolean;
  rows: BondDetailRow[];
  isFx: boolean;
  currencyLabel: string;
}>();
const emit = defineEmits<{ close: [] }>();
const ui = BOND_FX_UI_TEXT;
</script>

<template>
  <AppModal :open="props.open && props.rows.length > 0" :title="ui.DETAILS_TITLE" @close="emit('close')">
    <div class="events-scroll">
      <table>
        <thead>
          <tr>
            <th>{{ ui.COL_INDEX }}</th>
            <th>{{ ui.COL_EVENT }}</th>
            <th>{{ ui.COL_DATE }}</th>
            <template v-if="props.isFx">
              <th>{{ ui.COL_RATE }}</th>
              <th>{{ ui.COL_FX }}</th>
            </template>
            <th>{{ ui.COL_AMOUNT_RUB }}</th>
            <th>{{ ui.COL_CUMULATIVE }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in props.rows" :key="row.index">
            <td>{{ row.index }}</td>
            <td>{{ row.label }}</td>
            <td>{{ row.date }}</td>
            <template v-if="props.isFx">
              <td>{{ row.fxRate === null ? "—" : formatDecimal(row.fxRate) }}</td>
              <td>{{ row.amountFx === null ? "—" : formatDecimal(row.amountFx) + " " + props.currencyLabel }}</td>
            </template>
            <td>{{ formatDecimal(row.amountRub) }}</td>
            <td>{{ formatDecimal(row.cumulativeRub) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </AppModal>
</template>

<style scoped>
.events-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
.events-scroll table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
.events-scroll th, .events-scroll td { padding: 0.4rem 0.5rem; text-align: right; border-bottom: 1px solid var(--color-divider); white-space: nowrap; }
.events-scroll th:first-child, .events-scroll td:first-child, .events-scroll th:nth-child(2), .events-scroll td:nth-child(2) { text-align: left; }
</style>
