<script setup lang="ts">
import { nextTick, onUnmounted, ref, watch } from "vue";
import { useSessionAuth } from "./useSessionAuth";

const { required, authenticated, formOpen, busy, message, token, login, logout } = useSessionAuth();

const tokenInput = ref<HTMLInputElement | null>(null);
const submitBtn = ref<HTMLButtonElement | null>(null);
const triggerBtn = ref<HTMLButtonElement | null>(null);
const logoutBtn = ref<HTMLButtonElement | null>(null);
const root = ref<HTMLElement | null>(null);

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.stopImmediatePropagation();
    closePopover(true);
    return;
  }
  if (event.key === "Tab" && formOpen.value) trapFocus(event);
}

function trapFocus(event: KeyboardEvent): void {
  const first = tokenInput.value;
  const last = submitBtn.value;
  if (!first || !last) return;
  const active = document.activeElement;
  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

function onClickOutside(event: MouseEvent): void {
  if (root.value && !root.value.contains(event.target as Node)) closePopover(false);
}

function attachListeners(): void {
  document.addEventListener("keydown", onKeydown, true);
  document.addEventListener("click", onClickOutside);
}

function detachListeners(): void {
  document.removeEventListener("keydown", onKeydown, true);
  document.removeEventListener("click", onClickOutside);
}

function closePopover(restoreFocus: boolean): void {
  formOpen.value = false;
  message.value = "";
  detachListeners();
  if (restoreFocus) void nextTick(() => triggerBtn.value?.focus());
}

function togglePopover(): void {
  if (formOpen.value) closePopover(true);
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

watch(authenticated, (auth) => {
  if (!required.value) return;
  void nextTick(() => (auth ? logoutBtn.value : triggerBtn.value)?.focus());
});

onUnmounted(detachListeners);
</script>

<template>
  <div v-if="required" class="session-auth">
    <template v-if="authenticated">
      <span class="session-status" title="Запись в базу разрешена">
        <span class="session-icon" aria-hidden="true">🔓</span><span class="session-text">Открыто</span>
      </span>
      <button ref="logoutBtn" type="button" class="session-btn session-logout"
        aria-label="Запись открыта · Выйти" title="Запись открыта · Выйти" @click="logout">
        <span class="session-icon-collapsed" aria-hidden="true">🔓</span><span class="session-text">Выйти</span>
      </button>
    </template>
    <template v-else>
      <div ref="root" class="session-anchor">
        <button ref="triggerBtn" type="button" class="session-btn session-trigger" aria-haspopup="dialog"
          :aria-expanded="formOpen" aria-label="Войти для записи" title="Войти для записи" @click="togglePopover">
          <span class="session-icon" aria-hidden="true">🔒</span><span class="session-text">Войти для записи</span>
        </button>
        <form v-if="formOpen" class="session-popover" role="dialog" aria-label="Вход по токену"
          @submit.prevent="login">
          <label class="session-label" for="session-token">Токен записи</label>
          <input id="session-token" ref="tokenInput" v-model="token" type="password"
            class="form-control" autocomplete="off">
          <button ref="submitBtn" type="submit" class="btn btn-primary session-login" :disabled="busy">Войти</button>
          <p v-if="message" class="form-error" role="alert">{{ message }}</p>
        </form>
      </div>
    </template>
  </div>
</template>

<style scoped>
.session-auth {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 13px;
  min-width: 0;
  flex-shrink: 0;
}
.session-status {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  min-width: 0;
  color: var(--color-text-secondary);
  white-space: nowrap;
}
.session-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.session-icon-collapsed {
  display: none;
}
.session-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  white-space: nowrap;
  cursor: pointer;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  padding: 6px 9px;
  font: inherit;
  font-size: 13px;
  min-width: 0;
}
.session-btn:hover {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
}
.session-trigger {
  width: 100%;
  justify-content: flex-start;
  overflow: hidden;
}
.session-logout {
  flex-shrink: 0;
}
.session-anchor {
  position: static;
  width: 100%;
  min-width: 0;
}
.session-popover {
  position: absolute;
  left: calc(100% + 12px);
  bottom: 0;
  top: auto;
  right: auto;
  z-index: 320;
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

@media (min-width: 1024px) {
  :global(.app-shell.sidebar-collapsed .session-text),
  :global(.app-shell.sidebar-collapsed .session-status) {
    display: none;
  }
  :global(.app-shell.sidebar-collapsed .session-auth) {
    justify-content: center;
  }
  :global(.app-shell.sidebar-collapsed .session-trigger),
  :global(.app-shell.sidebar-collapsed .session-logout) {
    width: 36px;
    height: 36px;
    padding: 0;
    justify-content: center;
  }
  :global(.app-shell.sidebar-collapsed .session-icon-collapsed) {
    display: inline;
  }
  :global(.app-shell.sidebar-collapsed .session-logout) {
    border-color: var(--color-success);
    color: var(--color-success);
  }
}

@media (max-width: 1023px) {
  .session-popover {
    left: 0.625rem;
    right: 0.625rem;
    bottom: calc(100% + 8px);
    top: auto;
    width: auto;
    max-width: none;
    z-index: 320;
  }
}
</style>
