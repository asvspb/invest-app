/**
 * @fileoverview Daily NAV series and drawdown trigger for the Portfolio tab (iteration 4).
 */

import { onUnmounted, ref } from "vue";
import { apiFetchRaw, type ApiResponse } from "../api-client";

export interface NavPoint {
  asOfDate: string;
  totalValueRub: number;
  externalFlowRub: number;
  totalReturnIndex: number;
  hwmPeak: number;
  drawdown: number;
  daysBelowDTest: number;
  daysBelowDStop: number;
  valuationStale: boolean;
}

export interface NavTrigger {
  level: "normal" | "L1" | "L2";
  active: boolean;
  days: number;
  reasonRu: string;
}

export interface NavResponse {
  points: NavPoint[];
  current: NavPoint | null;
  trigger: NavTrigger | null;
  dStop: number;
  dBuffer: number;
  stale: boolean;
}

const API_TIMEOUT_MS = 15_000;

async function fetchJson(path: string, init: RequestInit = {}): Promise<ApiResponse<unknown>> {
  return apiFetchRaw<unknown>(path, { ...init, timeoutMs: API_TIMEOUT_MS });
}

export function usePortfolioNav() {
  const points = ref<NavPoint[]>([]);
  const current = ref<NavPoint | null>(null);
  const trigger = ref<NavTrigger | null>(null);
  const loading = ref(false);
  const recomputing = ref(false);
  const message = ref("");

  async function load(keepMessage = false): Promise<void> {
    loading.value = true;
    if (!keepMessage) message.value = "";
    try {
      const { status, body, networkError } = await fetchJson("/api/portfolio/nav?days=365");
      if (status !== 200) {
        message.value = (body as { error?: string } | null)?.error ?? networkError ?? `HTTP ${status}`;
        return;
      }
      const response = body as NavResponse;
      points.value = response.points ?? [];
      current.value = response.current ?? null;
      trigger.value = response.trigger ?? null;
    } finally {
      loading.value = false;
    }
  }

  async function recompute(): Promise<void> {
    recomputing.value = true;
    message.value = "";
    try {
      const { status, body, networkError } = await fetchJson("/api/portfolio/nav/recompute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (status !== 200) {
        message.value = (body as { error?: string } | null)?.error ?? networkError ?? `HTTP ${status}`;
        return;
      }
      const result = body as { point?: NavPoint | null; skipped?: string | null };
      message.value = result.point
        ? "Точка за сегодня пересчитана"
        : "Портфель пуст — день не записан";
      await load(true);
    } finally {
      recomputing.value = false;
    }
  }

  function onTabChanged(event: Event): void {
    const detail = (event as CustomEvent<{ tab?: string }>).detail;
    if (detail?.tab === "portfolio") void load();
  }
  document.addEventListener("tab:changed", onTabChanged);
  onUnmounted(() => document.removeEventListener("tab:changed", onTabChanged));

  void load();

  return { points, current, trigger, loading, recomputing, message, load, recompute };
}
