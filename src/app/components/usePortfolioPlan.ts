/**
 * @fileoverview Rebalance plan and event feed for the Portfolio tab (iteration 3b).
 * The plan is read-only until the user explicitly confirms it.
 */

import { onUnmounted, ref } from "vue";
import type { AssetClassId } from "@shared/advisor-types";

export interface PlanOrder {
  lotId: number | null;
  accountType: string;
  assetClass: AssetClassId;
  secid: string;
  side: "buy" | "sell";
  quantity: number;
  amountRub: number;
  estimatedTaxRub: number;
  feeRub: number;
  reason: string;
  warnings: string[];
}

export interface RebalancePlan {
  planId: string;
  policyVersionId: number;
  asOfDate: string;
  trigger: "drift" | "calendar" | "none";
  before: Record<string, number>;
  after: Record<string, number>;
  orders: PlanOrder[];
  feasible: boolean;
  violations: string[];
  gatesAfter: { overallStatus: string };
  disclaimerRu: string;
}

export interface PortfolioEvent {
  type: string;
  severity: "info" | "warning" | "critical";
  titleRu: string;
  detailRu: string;
  date: string;
  secid?: string;
}

const API_TIMEOUT_MS = 15_000;

async function fetchJson(path: string, init: RequestInit = {}): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const response = await fetch(path, { ...init, signal: controller.signal });
    const body = await response.json().catch(() => null) as unknown;
    return { status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}

export function usePortfolioPlan(reload: () => Promise<void>) {
  const plan = ref<RebalancePlan | null>(null);
  const events = ref<PortfolioEvent[]>([]);
  const planBusy = ref(false);
  const planMessage = ref("");
  const planError = ref("");

  async function loadPlan(): Promise<void> {
    try {
      const { status, body } = await fetchJson("/api/portfolio/rebalance-plan");
      if (status === 409) {
        plan.value = null;
        return;
      }
      if (status !== 200) throw new Error((body as { error?: string } | null)?.error ?? `HTTP ${status}`);
      plan.value = body as RebalancePlan;
    } catch (error) {
      planError.value = (error as Error).message;
      plan.value = null;
    }
  }

  async function loadEvents(): Promise<void> {
    try {
      const { status, body } = await fetchJson("/api/portfolio/events");
      if (status !== 200) return;
      events.value = (body as { events?: PortfolioEvent[] }).events ?? [];
    } catch {
      events.value = [];
    }
  }

  async function refreshAll(): Promise<void> {
    planError.value = "";
    await Promise.all([loadPlan(), loadEvents()]);
  }

  async function confirmPlan(): Promise<void> {
    const current = plan.value;
    if (!current || planBusy.value) return;
    planBusy.value = true;
    planMessage.value = "";
    try {
      const { status, body } = await fetchJson("/api/portfolio/rebalance/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: current.planId,
          policyVersionId: current.policyVersionId,
          orders: current.orders,
        }),
      });
      if (status !== 200) {
        throw new Error((body as { error?: string } | null)?.error ?? `HTTP ${status}`);
      }
      planMessage.value = "План подтверждён: сделки записаны";
      await reload();
      await refreshAll();
    } catch (error) {
      planMessage.value = `Не удалось подтвердить: ${(error as Error).message}`;
    } finally {
      planBusy.value = false;
    }
  }

  function onTabChanged(event: Event): void {
    const detail = (event as CustomEvent<{ tab?: string }>).detail;
    if (detail?.tab === "portfolio") void refreshAll();
  }
  document.addEventListener("tab:changed", onTabChanged);
  onUnmounted(() => document.removeEventListener("tab:changed", onTabChanged));

  void refreshAll();

  return { plan, events, planBusy, planMessage, planError, loadPlan, loadEvents, refreshAll, confirmPlan };
}
