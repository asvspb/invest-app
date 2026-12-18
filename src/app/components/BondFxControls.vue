<script setup lang="ts">
import { BOND_FX_UI_TEXT } from "@shared/bond-fx";
import type { FxBondTaxMode } from "@shared/bond-fx";

const props = defineProps<{
  currencyLabel: string;
  settlementLabel: string;
  buyFxRate: string;
  sellFxRate: string;
  taxMode: FxBondTaxMode;
  rateDate: string | null;
  loadingRate: boolean;
  rateError: string;
  nkdNote: string;
}>();
const emit = defineEmits<{
  "update:buyFxRate": [value: string];
  "update:sellFxRate": [value: string];
  "update:taxMode": [value: FxBondTaxMode];
  "load-cbr": [];
}>();

const ui = BOND_FX_UI_TEXT;
const TAX_MODES: Array<{ id: FxBondTaxMode; label: string }> = [
  { id: "regular", label: ui.TAX_REGULAR },
  { id: "ldv", label: ui.TAX_LDV },
  { id: "iis3", label: ui.TAX_IIS3 },
  { id: "none", label: ui.TAX_NONE },
];

function onDecimal(event: Event, field: "buy" | "sell"): void {
  const input = event.target as HTMLInputElement;
  let value = input.value.replace(",", ".").replace(/[^\d.]/g, "");
  const parts = value.split(".");
  if (parts.length > 2) value = parts[0] + "." + parts.slice(1).join("");
  input.value = value;
  if (field === "buy") emit("update:buyFxRate", value);
  else emit("update:sellFxRate", value);
}

function formatDate(iso: string | null): string {
  if (!iso) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
  }
  return iso;
}
</script>

<template>
  <div class="bond-fx-controls">
    <p class="fx-badge">
      <strong>{{ ui.BADGE_TITLE }}</strong> · {{ ui.NOMINAL_PREFIX }} {{ props.currencyLabel }}
      · {{ ui.SETTLEMENT_PREFIX }} {{ props.settlementLabel }}
    </p>
    <div class="form-row">
      <div class="form-group col-md-6">
        <label :for="'bond-fx-buy'">Курс {{ props.currencyLabel }}/₽ при покупке</label>
        <input id="bond-fx-buy" type="text" class="form-control" inputmode="decimal"
          :value="props.buyFxRate" @input="onDecimal($event, 'buy')">
      </div>
      <div class="form-group col-md-6">
        <label for="bond-fx-sell">Прогноз курса при продаже</label>
        <input id="bond-fx-sell" type="text" class="form-control" inputmode="decimal"
          :value="props.sellFxRate" @input="onDecimal($event, 'sell')">
      </div>
    </div>
    <div class="fx-rate-row">
      <button type="button" class="btn btn-secondary btn-sm" :disabled="props.loadingRate" @click="emit('load-cbr')">
        {{ props.loadingRate ? "…" : ui.CBR_BUTTON }}
      </button>
      <span v-if="props.rateDate" class="field-hint">{{ ui.CBR_DATE_PREFIX }} {{ formatDate(props.rateDate) }}</span>
      <span v-if="props.nkdNote" class="field-hint">{{ props.nkdNote }}</span>
    </div>
    <p v-if="props.rateError" class="form-error" role="alert">{{ props.rateError }}</p>
    <div class="fx-tax-row">
      <span class="fx-tax-label">{{ ui.TAX_MODE_LABEL }}</span>
      <div class="data-seg-group" role="group" :aria-label="ui.TAX_MODE_LABEL">
        <button v-for="mode in TAX_MODES" :key="mode.id" type="button" class="data-seg-btn"
          :class="{ 'data-seg-active': props.taxMode === mode.id }"
          :aria-pressed="props.taxMode === mode.id"
          @click="emit('update:taxMode', mode.id)">{{ mode.label }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bond-fx-controls { margin: 0.75rem 0; padding: 0.6rem 0.7rem; border: 1px solid var(--color-primary-border); border-radius: var(--radius-md); background: var(--color-primary-light); }
.fx-badge { margin: 0 0 0.5rem; font-size: 0.82rem; color: var(--color-text-primary); }
.fx-rate-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-bottom: 0.4rem; }
.fx-tax-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
.fx-tax-label { font-size: 0.8rem; color: var(--color-text-secondary); }
</style>
