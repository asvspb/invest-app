/**
 * @fileoverview Reactive toast notification bus (Stage 5B).
 * Max 3 visible, auto-dismiss 3.5 s, timers cleaned on dismiss.
 */

import { ref } from "vue";

export type ToastKind = "success" | "info" | "error";

export interface ToastItem {
  id: number;
  text: string;
  kind: ToastKind;
}

const MAX_VISIBLE = 3;
const AUTO_DISMISS_MS = 3500;

const toasts = ref<ToastItem[]>([]);
let nextId = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function dismissToast(id: number): void {
  const timer = timers.get(id);
  if (timer !== undefined) {
    clearTimeout(timer);
    timers.delete(id);
  }
  toasts.value = toasts.value.filter((toast) => toast.id !== id);
}

export function showToast(text: string, kind: ToastKind = "info"): void {
  const id = nextId;
  nextId += 1;
  toasts.value = [...toasts.value, { id, text, kind }];
  while (toasts.value.length > MAX_VISIBLE) {
    const oldest = toasts.value[0];
    if (oldest === undefined) break;
    dismissToast(oldest.id);
  }
  timers.set(
    id,
    setTimeout(() => dismissToast(id), AUTO_DISMISS_MS),
  );
}

export function useToasts() {
  return { toasts, dismissToast };
}
