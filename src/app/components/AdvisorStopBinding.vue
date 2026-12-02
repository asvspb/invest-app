<script setup lang="ts">
import type { StopBinding } from "@shared/advisor-types";

const props = defineProps<{ binding: StopBinding }>();
defineEmits<{ cut: [] }>();
</script>

<template>
  <div class="adv-binding" :class="props.binding.passes ? 'binding-pass' : 'binding-fail'">
    <p class="tax-highlight">{{ props.binding.passes ? "✓" : "⚠" }}: {{ props.binding.verdictRu }}</p>
  </div>
  <button v-if="!props.binding.passes" type="button" class="btn btn-primary" @click="$emit('cut')">
    Резать акции до нормы
  </button>
</template>
