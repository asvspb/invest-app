<script setup lang="ts">
import { BOND_COUPON_UI_TEXT } from "@shared/bond-schedule";
import { computed, ref } from "vue";
import type { BondCouponItem } from "@shared/types";
import DateInput from "./DateInput.vue";

const props = defineProps<{
  modelValue: BondCouponItem[];
  /** Hide coupons before this ISO date unless "show past" is enabled. */
  minDate?: string;
  /** Currency label for the FX coupon field (₽ / USD / CNY). */
  currencyLabel?: string;
  /** FX bonds edit coupon.valueFx instead of coupon.valueRub. */
  useFxField?: boolean;
}>();

const emit = defineEmits<{
  "update:modelValue": [value: BondCouponItem[]];
  add: [];
  remove: [index: number];
}>();

const showPast = ref(false);

const rows = computed(() =>
  props.modelValue
    .map((coupon, index) => ({ coupon, index }))
    .filter(({ coupon }) => showPast.value
      || props.minDate === undefined
      || coupon.date >= props.minDate),
);

const hiddenCount = computed(() => props.modelValue.length - rows.value.length);

function update(index: number, patch: Partial<BondCouponItem>): void {
  emit(
    "update:modelValue",
    props.modelValue.map((coupon, i) => (i === index ? { ...coupon, ...patch } : coupon)),
  );
}

function onValue(index: number, event: Event): void {
  const value = Number((event.target as HTMLInputElement).value);
  const amount = Number.isFinite(value) ? value : 0;
  update(index, props.useFxField ? { valueFx: amount } : { valueRub: amount });
}
</script>

<template>
  <div class="coupon-editor">
    <div class="coupon-head">
      <span>График купонов ({{ rows.length }} из {{ modelValue.length }}<template v-if="props.currencyLabel">, {{ props.currencyLabel }}</template>)</span>
      <button type="button" class="coupon-btn" @click="$emit('add')">+ Купон</button>
    </div>

    <label v-if="hiddenCount > 0" class="past-toggle">
      <input v-model="showPast" type="checkbox">
      Показать прошлые ({{ hiddenCount }})
    </label>

    <p v-if="rows.length === 0" class="field-hint">
      {{ hiddenCount > 0 ? BOND_COUPON_UI_TEXT.EMPTY_NO_FUTURE_HINT : BOND_COUPON_UI_TEXT.EMPTY_DISCOUNT_HINT }}
    </p>

    <div v-for="row in rows" :key="row.index" class="coupon-row">
      <DateInput :model-value="row.coupon.date"
        @update:model-value="update(row.index, { date: $event })" />
      <input type="number" class="form-control" step="0.01" min="0"
        :value="props.useFxField ? (row.coupon.valueFx ?? 0) : row.coupon.valueRub"
        @input="onValue(row.index, $event)">
      <button type="button" class="coupon-btn" @click="$emit('remove', row.index)">×</button>
    </div>
  </div>
</template>

<style scoped>
.coupon-editor {
  margin-top: 0.75rem;
  border-top: 1px solid var(--color-divider);
  padding-top: 0.75rem;
}

.coupon-head,
.coupon-row {
  display: flex;
  gap: 0.5rem;
  align-items: center;
}

.coupon-head {
  justify-content: space-between;
  font-size: 0.9rem;
  color: var(--color-text-secondary);
}

.past-toggle {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin-top: 0.4rem;
  font-size: 0.85rem;
  color: var(--color-text-secondary);
}

.coupon-row {
  margin-top: 0.4rem;
}

.coupon-row .form-control:first-child {
  flex: 1.2;
}

.coupon-row .form-control:nth-child(2) {
  flex: 1;
}

.coupon-btn {
  padding: 0.45rem 0.7rem;
  border: 1px solid var(--color-divider);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text-primary);
  cursor: pointer;
  white-space: nowrap;
}
</style>
