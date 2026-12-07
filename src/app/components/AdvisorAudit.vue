<script setup lang="ts">
import type { AuditResult } from "@shared/advisor-types";

const props = defineProps<{ audit: AuditResult }>();
</script>

<template>
  <p class="audit-badge" :class="props.audit.problemsRu.length === 0 ? 'audit-ok' : 'audit-bad'">
    {{ props.audit.problemsRu.length === 0 ? "✓" : "⚠" }}
    {{ props.audit.problemsRu.length === 0
      ? "Арифметический аудит §17: пройден (Σ долей = 100%, Σ₽ = капиталу)"
      : `Аудит §17: ${props.audit.problemsRu.join("; ")}` }}
  </p>
</template>
