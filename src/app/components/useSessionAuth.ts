/**
 * @fileoverview Session login/logout state for the header widget (spec-write-session.md part 4).
 * Never logs the token; token ref is cleared immediately after each login attempt.
 */

import { onMounted, onUnmounted, ref } from "vue";
import { AUTH_CHANGED_EVENT, AUTH_REQUIRED_EVENT, apiFetchRaw, apiRequestJson } from "../api-client";

function notifyAuthChanged(authenticated: boolean): void {
  document.dispatchEvent(new CustomEvent(AUTH_CHANGED_EVENT, { detail: { authenticated } }));
}

interface SessionStatus {
  required: boolean;
  authenticated: boolean;
  mode: "token" | "loopback";
}

export function useSessionAuth() {
  const required = ref(false);
  const authenticated = ref(false);
  const formOpen = ref(false);
  const busy = ref(false);
  const message = ref("");
  const token = ref("");

  async function loadStatus(): Promise<void> {
    try {
      const { ok, body } = await apiFetchRaw<SessionStatus>("/api/auth/session");
      if (!ok || !body) return;
      required.value = body.required;
      authenticated.value = body.authenticated;
    } catch {
      // Status endpoint unavailable: keep the widget closed, GET is read-only.
    }
  }

  function onAuthRequired(): void {
    if (!required.value) void loadStatus();
    formOpen.value = true;
    message.value = "Для сохранения данных введите токен записи";
  }

  async function login(): Promise<void> {
    if (busy.value || token.value.trim() === "") {
      message.value = token.value.trim() === "" ? "Введите токен" : "";
      return;
    }
    busy.value = true;
    message.value = "";
    const { ok, status, body, networkError } = await apiFetchRaw<SessionStatus>("/api/auth/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: token.value }),
    });
    // Clear immediately in every branch — the token must not linger in the DOM/memory.
    token.value = "";
    busy.value = false;
    if (ok && body?.authenticated) {
      authenticated.value = true;
      required.value = true;
      formOpen.value = false;
      message.value = "";
      notifyAuthChanged(true);
      return;
    }
    if (status === 401) {
      message.value = "Неверный токен";
    } else if (status === 403) {
      message.value = "Запрос заблокирован проверкой origin";
    } else if (status === 0) {
      message.value = networkError ?? "Нет связи с сервером";
    } else {
      message.value = "Не удалось войти";
    }
  }

  async function logout(): Promise<void> {
    try {
      await apiRequestJson<{ authenticated: boolean }>("/api/auth/session", {
        method: "DELETE",
      });
    } catch {
      // Ignore logout network errors; the widget switches to the locked state anyway.
    }
    authenticated.value = false;
    formOpen.value = false;
    message.value = "";
    notifyAuthChanged(false);
  }

  onMounted(() => {
    document.addEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
    void loadStatus();
  });
  onUnmounted(() => {
    document.removeEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
  });

  return { required, authenticated, formOpen, busy, message, token, login, logout };
}
