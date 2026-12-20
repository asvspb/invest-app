<script lang="ts">
// Module-level counter shared by all instances, so ids never collide
// (a counter inside <script setup> resets per instance — duplicate id bug).
let modalCount = 0;
</script>

<script setup lang="ts">
import { nextTick, onUnmounted, ref, watch } from "vue";

const props = defineProps<{
  open: boolean;
  title: string;
  wide?: boolean;
}>();

const emit = defineEmits<{
  close: [];
}>();

const closeBtn = ref<HTMLElement | null>(null);
const titleId = `app-modal-title-${++modalCount}`;
let previousFocus: HTMLElement | null = null;

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") emit("close");
}

function detach(): void {
  document.removeEventListener("keydown", onKeydown);
}

function attach(): void {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.addEventListener("keydown", onKeydown);
  void nextTick(() => closeBtn.value?.focus());
}

function restoreFocus(): void {
  if (previousFocus && previousFocus.isConnected) previousFocus.focus();
  previousFocus = null;
}

watch(
  () => props.open,
  (open) => {
    if (open) attach();
    else {
      detach();
      restoreFocus();
    }
  },
);

onUnmounted(() => {
  detach();
});
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="modal" @click.self="emit('close')">
      <div class="modal-content" :class="{ 'modal-content--wide': props.wide }" role="dialog" aria-modal="true" :aria-labelledby="titleId">
        <div class="modal-header">
          <h2 :id="titleId">{{ title }}</h2>
          <button ref="closeBtn" type="button" class="modal-close" aria-label="Закрыть"
            @click="emit('close')">×</button>
        </div>
        <div class="modal-body">
          <slot />
        </div>
      </div>
    </div>
  </Teleport>
</template>
