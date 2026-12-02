<script setup lang="ts">
import type { BondCouponItem } from "@shared/types";

const props = defineProps<{ modelValue: BondCouponItem[] }>();
const emit = defineEmits<{
  "update:modelValue": [value: BondCouponItem[]];
  add: [];
  remove: [index: number];
}>();

function update(index: number, patch: Partial<BondCouponItem>): void {
  emit(
    "update:modelValue",
    props.modelValue.map((coupon, i) => (i === index ? { ...coupon, ...patch } : coupon)),
  );
}

function onDate(index: number, event: Event): void {
  update(index, { date: (event.target as HTMLInputElement).value });
}

function onValue(index: number, event: Event): void {
  const value = Number((event.target as HTMLInputElement).value);
  update(index, { valueRub: Number.isFinite(value) ? value : 0 });
}
</script>

<template>
  <div class="coupon-editor">
    <div class="coupon-head">
      <span>График купонов ({{ modelValue.length }})</span>
      <button type="button" class="coupon-btn" @click="$emit('add')">+ Купон</button>
    </div>

    <p v-if="modelValue.length === 0" class="field-hint">
      Купонов нет — бумага дисконтная или график не загружен.
    </p>

    <div v-for="(coupon, index) in modelValue" :key="index" class="coupon-row">
      <input type="date" class="form-control" :value="coupon.date" @input="onDate(index, $event)">
      <input type="number" class="form-control" step="0.01" min="0"
        :value="coupon.valueRub" @input="onValue(index, $event)">
      <button type="button" class="coupon-btn" @click="$emit('remove', index)">×</button>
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
