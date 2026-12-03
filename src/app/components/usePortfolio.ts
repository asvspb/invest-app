/**
 * @fileoverview Portfolio ledger tab: active policy, lots, transactions and drift.
 * Reads /api/portfolio/*; writes only via explicit user actions.
 */

import { computed, onUnmounted, ref } from "vue";
import { ASSET_CLASSES, ASSET_ORDER } from "@shared/advisor-portfolio";
import type { AssetClassId } from "@shared/advisor-types";

export interface PolicyRow {
  id: number;
  version_label: string;
  approved_at: string;
  as_of_date: string;
  d_stop: number;
  d_buffer: number;
  weights_json: string;
  gates_json: string;
  is_active: number;
}

export interface LotRow {
  id: number;
  account_type: string;
  asset_class: string;
  secid: string;
  title: string;
  quantity: number;
  avg_buy_price: number;
  buy_date: string;
  maturity_date: string | null;
  status: string;
}

export interface TransactionRow {
  id: number;
  ts: string;
  kind: string;
  account_type: string;
  secid: string;
  quantity: number;
  amount_rub: number;
  reason: string | null;
}

export interface NewLot {
  accountType: string;
  assetClass: string;
  secid: string;
  title: string;
  quantity: number;
  avgBuyPrice: number;
  buyDate: string;
  maturityDate: string | null;
}

export interface DriftRow {
  id: AssetClassId;
  name: string;
  target: number;
  fact: number;
  delta: number;
}

export interface ValuationLot {
  lotId: number;
  secid: string;
  priceRub: number;
  valueRub: number;
  priceSource: "moex_iss" | "cbr_metal" | "cost_basis";
  currency: string;
  fxRateUsed: number;
  asOf: string;
  stale: boolean;
}

export interface G8Result {
  status: "PASS" | "FAIL" | "UNVERIFIED";
  reasons: string[];
  checkedLots: number;
}

export interface ValuationResponse {
  asOfDate: string;
  lots: ValuationLot[];
  totals: { marketValueRub: number; costBasisRub: number; pnlRub: number };
  byClass: Record<string, { valueRub: number; share: number }>;
  stale: boolean;
  g8: G8Result;
}

const API_TIMEOUT_MS = 8_000;

async function apiFetch(path: string, init: RequestInit = {}): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const response = await fetch(path, { ...init, signal: controller.signal });
    const payload = await response.json().catch(() => null) as unknown;
    if (!response.ok) {
      const message = (payload as { error?: string } | null)?.error ?? `HTTP ${response.status}`;
      throw new Error(message);
    }
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

export function usePortfolio() {
  const policies = ref<PolicyRow[]>([]);
  const lots = ref<LotRow[]>([]);
  const transactions = ref<TransactionRow[]>([]);
  const valuation = ref<ValuationResponse | null>(null);
  const loading = ref(false);
  const busy = ref(false);
  const errorText = ref("");

  const activePolicy = computed(() => policies.value.find((row) => row.is_active === 1) ?? null);

  const targetWeights = computed<Partial<Record<AssetClassId, number>>>(() => {
    const policy = activePolicy.value;
    if (!policy) return {};
    try {
      const parsed = JSON.parse(policy.weights_json) as Record<string, number>;
      return parsed;
    } catch {
      return {};
    }
  });

  const gatesStatus = computed(() => {
    const policy = activePolicy.value;
    if (!policy) return "";
    try {
      const parsed = JSON.parse(policy.gates_json) as { overallStatus?: string };
      return parsed.overallStatus ?? "";
    } catch {
      return "";
    }
  });

  const openLots = computed(() => lots.value.filter((lot) => lot.status === "open"));

  const factByClass = computed<Record<string, number>>(() => {
    if (valuation.value && openLots.value.length > 0) {
      const totals: Record<string, number> = {};
      for (const [id, entry] of Object.entries(valuation.value.byClass)) {
        totals[id] = entry.valueRub;
      }
      return totals;
    }
    const totals: Record<string, number> = {};
    for (const lot of openLots.value) {
      const value = lot.quantity * lot.avg_buy_price;
      totals[lot.asset_class] = (totals[lot.asset_class] ?? 0) + value;
    }
    return totals;
  });

  const factTotal = computed(() => {
    if (valuation.value && openLots.value.length > 0) return valuation.value.totals.marketValueRub;
    return Object.values(factByClass.value).reduce((a, b) => a + b, 0);
  });

  const valuationByLot = computed<Record<number, ValuationLot>>(() => {
    const map: Record<number, ValuationLot> = {};
    for (const lot of valuation.value?.lots ?? []) map[lot.lotId] = lot;
    return map;
  });

  const g8 = computed(() => valuation.value?.g8 ?? null);
  const marketPnl = computed(() => valuation.value?.totals.pnlRub ?? 0);

  const drift = computed<DriftRow[]>(() => ASSET_ORDER.map((id) => {
    const target = (targetWeights.value[id] ?? 0) * 100;
    const fact = factTotal.value > 0
      ? ((factByClass.value[id] ?? 0) / factTotal.value) * 100
      : 0;
    return { id, name: ASSET_CLASSES[id].nameRu, target, fact, delta: fact - target };
  }));

  async function load(refresh = false): Promise<void> {
    loading.value = true;
    errorText.value = "";
    try {
      const [policyPayload, lotPayload, txPayload] = await Promise.all([
        apiFetch("/api/portfolio/policies"),
        apiFetch("/api/portfolio/lots"),
        apiFetch("/api/portfolio/transactions?limit=100"),
      ]);
      policies.value = (policyPayload as { policies?: PolicyRow[] }).policies ?? [];
      lots.value = (lotPayload as { lots?: LotRow[] }).lots ?? [];
      transactions.value = (txPayload as { transactions?: TransactionRow[] }).transactions ?? [];
      if (lots.value.some((lot) => lot.status === "open")) {
        try {
          valuation.value = await apiFetch(
            `/api/portfolio/valuation${refresh ? "?refresh=1" : ""}`,
          ) as ValuationResponse;
        } catch (error) {
          // Quotes unavailable: keep cost-basis drift and show the reason.
          valuation.value = null;
          errorText.value = (error as Error).message;
        }
      } else {
        valuation.value = null;
      }
    } catch (error) {
      errorText.value = (error as Error).message;
    } finally {
      loading.value = false;
    }
  }

  async function addLot(input: NewLot): Promise<boolean> {
    busy.value = true;
    errorText.value = "";
    try {
      await apiFetch("/api/portfolio/lots", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      await load();
      return true;
    } catch (error) {
      errorText.value = (error as Error).message;
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function closeLot(lotId: number, reason: string): Promise<void> {
    busy.value = true;
    errorText.value = "";
    try {
      await apiFetch(`/api/portfolio/lots/${lotId}?reason=${encodeURIComponent(reason)}`, {
        method: "DELETE",
      });
      await load();
    } catch (error) {
      errorText.value = (error as Error).message;
    } finally {
      busy.value = false;
    }
  }

  function money(value: number): string {
    return value.toLocaleString("ru-RU", { maximumFractionDigits: 0 });
  }

  void load();

  function onTabChanged(event: Event): void {
    const detail = (event as CustomEvent<{ tab?: string }>).detail;
    if (detail?.tab === "portfolio") void load();
  }
  document.addEventListener("tab:changed", onTabChanged);
  onUnmounted(() => document.removeEventListener("tab:changed", onTabChanged));

  return {
    policies,
    lots,
    openLots,
    transactions,
    valuation,
    valuationByLot,
    g8,
    marketPnl,
    activePolicy,
    gatesStatus,
    drift,
    factTotal,
    loading,
    busy,
    errorText,
    addLot,
    closeLot,
    load,
    money,
    round2,
  };
}
