<script setup lang="ts">
import { useToasts, type ToastKind } from "../../../ui/toast";

const { toasts, dismissToast } = useToasts();

const KIND_GLYPH: Record<ToastKind, string> = {
  success: "✓",
  info: "i",
  error: "!",
};
const KIND_LABEL: Record<ToastKind, string> = {
  success: "успешно",
  info: "инфо",
  error: "ошибка",
};
</script>

<template>
  <div class="toast-host" aria-live="polite">
    <div v-for="toast in toasts" :key="toast.id" class="toast-item" :class="`toast-${toast.kind}`">
      <span class="toast-glyph" :aria-label="KIND_LABEL[toast.kind]" aria-hidden="true">
        {{ KIND_GLYPH[toast.kind] }}
      </span>
      <span class="toast-text">{{ toast.text }}</span>
      <button type="button" class="toast-close" aria-label="Закрыть уведомление"
        @click="dismissToast(toast.id)">×</button>
    </div>
  </div>
</template>
