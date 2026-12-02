<script setup lang="ts">
import { ref, watch } from "vue";
import { formatRuDate, parseRuDate } from "@shared/bond-dates";

const props = defineProps<{
  modelValue: string;
  id?: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{ "update:modelValue": [value: string] }>();

const draft = ref(formatRuDate(props.modelValue));

watch(
  () => props.modelValue,
  (value) => {
    draft.value = formatRuDate(value);
  },
);

function onInput(event: Event): void {
  draft.value = (event.target as HTMLInputElement).value;
  const iso = parseRuDate(draft.value);
  if (iso !== null) emit("update:modelValue", iso);
}

function onBlur(): void {
  const iso = parseRuDate(draft.value);
  draft.value = formatRuDate(iso ?? props.modelValue);
}
</script>

<template>
  <input :id="id" type="text" class="form-control" inputmode="numeric"
    placeholder="ДД.ММ.ГГГГ" :value="draft" :disabled="disabled"
    @input="onInput" @blur="onBlur">
</template>
