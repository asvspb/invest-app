<script setup lang="ts">
import { nextTick, onUnmounted, ref, watch } from "vue";
import { useSessionAuth } from "./useSessionAuth";

const { required, authenticated, formOpen, busy, message, token, login, logout } = useSessionAuth();

const tokenInput = ref<HTMLInputElement | null>(null);
const root = ref<HTMLElement | null>(null);

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") closePopover();
}

function onClickOutside(event: MouseEvent): void {
  if (root.value && !root.value.contains(event.target as Node)) closePopover();
}

function attachListeners(): void {
  document.addEventListener("keydown", onKeydown);
  document.addEventListener("click", onClickOutside);
}

function detachListeners(): void {
  document.removeEventListener("keydown", onKeydown);
  document.removeEventListener("click", onClickOutside);
}

function closePopover(): void {
  formOpen.value = false;
  message.value = "";
  detachListeners();
}

function togglePopover(): void {
  if (formOpen.value) closePopover();
  else formOpen.value = true;
}

watch(formOpen, (open) => {
  if (open) {
    attachListeners();
    void nextTick(() => tokenInput.value?.focus());
  } else {
    detachListeners();
  }
});

onUnmounted(detachListeners);
</script>

<template>
  <div v-if="required" class="session-auth">
    <template v-if="authenticated">
      <span class="session-status" title="Запись в базу разрешена">🔓 Запись открыта</span>
      <button type="button" class="session-btn" @click="logout">Выйти</button>
    </template>
    <template v-else>
      <div ref="root" class="session-anchor">
        <button type="button" class="session-btn" aria-haspopup="dialog" :aria-expanded="formOpen"
          @click="togglePopover">🔒 Войти для записи</button>
        <form v-if="formOpen" class="session-popover" role="dialog" aria-label="Вход по токену"
          @submit.prevent="login">
          <label class="session-label" for="session-token">Токен записи</label>
          <input id="session-token" ref="tokenInput" v-model="token" type="password"
            class="form-control" autocomplete="off">
          <button type="submit" class="btn btn-primary session-login" :disabled="busy">Войти</button>
          <p v-if="message" class="form-error" role="alert">{{ message }}</p>
        </form>
      </div>
    </template>
  </div>
</template>

<style scoped>
.session-auth {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  flex-shrink: 0;
}
.session-status {
  white-space: nowrap;
}
.session-btn {
  white-space: nowrap;
  cursor: pointer;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  padding: 6px 10px;
  font: inherit;
  font-size: 13px;
}
.session-btn:hover {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
}
.session-anchor {
  position: relative;
}
.session-popover {
  position: absolute;
  right: 0;
  top: calc(100% + 8px);
  z-index: 200;
  width: 280px;
  max-width: calc(100vw - 2rem);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  padding: 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}
.session-label {
  margin-bottom: 0;
  font-size: 0.8rem;
}
.session-login {
  min-height: 36px;
}
</style>
