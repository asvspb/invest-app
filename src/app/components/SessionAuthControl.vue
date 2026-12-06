<script setup lang="ts">
import { useSessionAuth } from "./useSessionAuth";

const { required, authenticated, formOpen, busy, message, token, login, logout } = useSessionAuth();

function toggleForm(): void {
  formOpen.value = !formOpen.value;
  if (!formOpen.value) message.value = "";
}
</script>

<template>
  <div v-if="required" class="session-auth">
    <template v-if="authenticated">
      <span class="session-status" title="Запись в базу разрешена">🔓 Запись открыта</span>
      <button type="button" class="session-btn" @click="logout">Выйти</button>
    </template>
    <template v-else>
      <button type="button" class="session-btn" @click="toggleForm">🔒 Войти для записи</button>
      <form v-if="formOpen" class="session-form" @submit.prevent="login">
        <input
          v-model="token"
          type="password"
          autocomplete="off"
          placeholder="токен записи"
          aria-label="Токен записи"
        />
        <button type="submit" :disabled="busy">Войти</button>
        <span v-if="message" class="session-error">{{ message }}</span>
      </form>
    </template>
  </div>
</template>

<style scoped>
.session-auth {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
.session-status {
  white-space: nowrap;
}
.session-btn {
  cursor: pointer;
  border: 1px solid var(--border-color, #ccc);
  border-radius: 6px;
  background: transparent;
  padding: 4px 10px;
  color: inherit;
}
.session-form {
  display: flex;
  align-items: center;
  gap: 6px;
}
.session-form input {
  width: 140px;
}
.session-error {
  color: #dc2626;
}
</style>
