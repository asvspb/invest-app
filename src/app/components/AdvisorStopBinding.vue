<script setup lang="ts">
import type { StopBinding } from "@shared/advisor-types";

const props = defineProps<{ binding: StopBinding }>();
defineEmits<{ cut: [] }>();
</script>

<template>
  <div class="adv-binding" :class="props.binding.passes ? 'binding-pass' : 'binding-fail'">
    <span class="adv-binding-status">
      {{ props.binding.passes ? "✓" : "⚠" }} {{ props.binding.verdictRu }}
    </span>
    <button v-if="props.binding.canCutEquities" type="button" class="btn btn-primary btn-sm"
      @click="$emit('cut')">Резать акции до нормы</button>
  </div>
</template>
