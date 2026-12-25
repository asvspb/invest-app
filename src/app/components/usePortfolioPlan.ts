/**
 * @fileoverview Rebalance plan and event feed for the Portfolio tab (iteration 3b).
 * The plan is read-only until the user explicitly confirms it.
 */

import { onUnmounted, ref } from "vue";
import type { AssetClassId } from "@shared/advisor-types";
import type { MacroPassport } from "@shared/macro-passport";
import { apiFetchRaw, type ApiResponse } from "../api-client";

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
  residualCashRub: number;
  totalTaxRub: number;
  totalFeeRub: number;
  gatesAfter: { overallStatus: string };
  /** Этап M5.1: справочный снимок макро-среды (не влияет на веса и ордера). */
  macroPassport?: MacroPassport | null;
  macroPassportNoteRu?: string;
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

async function fetchJson(path: string, init: RequestInit = {}): Promise<ApiResponse<unknown>> {
  return apiFetchRaw<unknown>(path, { ...init, timeoutMs: API_TIMEOUT_MS });
}

export function usePortfolioPlan(reload: () => Promise<void>) {
  const plan = ref<RebalancePlan | null>(null);
  const events = ref<PortfolioEvent[]>([]);
  const planBusy = ref(false);
  const planMessage = ref("");
  const planError = ref("");
  const cashRubInput = ref("0");
  let appliedCashRub = 0;

  async function loadPlan(): Promise<void> {
    try {
      const query = appliedCashRub > 0 ? `?cashRub=${encodeURIComponent(String(appliedCashRub))}` : "";
      const { status, body, networkError } = await fetchJson(`/api/portfolio/rebalance-plan${query}`);
      if (status === 409) {
        plan.value = null;
        return;
      }
      if (status !== 200) throw new Error((body as { error?: string } | null)?.error ?? networkError ?? `HTTP ${status}`);
      plan.value = body as RebalancePlan;
    } catch (error) {
      planError.value = (error as Error).message;
      plan.value = null;
    }
  }

  async function recalcPlan(): Promise<void> {
    const parsed = Number(cashRubInput.value.trim() || "0");
    if (!Number.isFinite(parsed) || parsed < 0) {
      planError.value = "Свободный кэш должен быть неотрицательным числом";
      return;
    }
    appliedCashRub = parsed;
    planError.value = "";
    await loadPlan();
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
      const { status, body, networkError } = await fetchJson("/api/portfolio/rebalance/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: current.planId,
          policyVersionId: current.policyVersionId,
          orders: current.orders,
        }),
      });
      if (status !== 200) {
        throw new Error((body as { error?: string } | null)?.error ?? networkError ?? `HTTP ${status}`);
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

  return {
    plan, events, planBusy, planMessage, planError, cashRubInput,
    loadPlan, loadEvents, refreshAll, confirmPlan, recalcPlan,
  };
}
