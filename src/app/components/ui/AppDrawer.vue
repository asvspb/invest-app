<script lang="ts">
// Module-level counter shared by all instances, so ids never collide
// (a counter inside <script setup> resets per instance — duplicate id bug).
let drawerCount = 0;
</script>

<script setup lang="ts">
import { nextTick, onUnmounted, ref, watch } from "vue";

const props = defineProps<{
  open: boolean;
  title: string;
  subtitle?: string;
}>();

const emit = defineEmits<{
  close: [];
}>();

const closeBtn = ref<HTMLElement | null>(null);
const titleId = `app-drawer-title-${++drawerCount}`;
let previousFocus: HTMLElement | null = null;

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") emit("close");
}

function attach(): void {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.addEventListener("keydown", onKeydown);
  document.body.style.overflow = "hidden";
  void nextTick(() => closeBtn.value?.focus());
}

function detach(): void {
  document.removeEventListener("keydown", onKeydown);
  document.body.style.overflow = "";
  if (previousFocus && previousFocus.isConnected) previousFocus.focus();
  previousFocus = null;
}

watch(
  () => props.open,
  (open) => {
    if (open) attach();
    else detach();
  },
);

onUnmounted(() => {
  detach();
});
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="drawer-backdrop" @click.self="emit('close')">
      <aside class="drawer-panel" role="dialog" aria-modal="true" :aria-labelledby="titleId">
        <div class="drawer-header">
          <div>
            <h2 :id="titleId">{{ title }}</h2>
            <p v-if="subtitle" class="drawer-subtitle">{{ subtitle }}</p>
          </div>
          <button ref="closeBtn" type="button" class="modal-close" aria-label="Закрыть"
            @click="emit('close')">×</button>
        </div>
        <div class="drawer-body">
          <slot />
        </div>
        <div v-if="$slots.footer" class="drawer-footer">
          <slot name="footer" />
        </div>
      </aside>
    </div>
  </Teleport>
</template>
