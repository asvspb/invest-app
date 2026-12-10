/**
 * @fileoverview Composable for Model Portfolio Sandbox: loads live ticker specs once
 * on basket change, hydrates optional /api/profile defaults, and runs synchronous simulation.
 */

import { computed, onMounted, ref, watch } from "vue";
import { apiRequestJson } from "../api-client";
import { useSandboxStore } from "../sandbox-store";
import { simulateSandboxPortfolio } from "@shared/sandbox-sim";
import type {
  SandboxResolveResponse,
  SandboxSearchItem,
  SandboxSecuritySpec,
  SandboxSimResult,
} from "@shared/sandbox-types";

export function useSandboxPortfolio() {
  const store = useSandboxStore();
  const specs = ref<Record<string, SandboxSecuritySpec>>({});
  const asOfDate = ref(new Date().toISOString().slice(0, 10));
  const spotUsdRub = ref(80);
  const spotGoldRubPerGram = ref(10_000);
  const spotKeyRatePercent = ref(14);
  const knownMissing = ref<Record<string, true>>({});
  const stale = ref(false);
  const loading = ref(false);
  const errorText = ref("");

  const searchResults = ref<SandboxSearchItem[]>([]);
  const searching = ref(false);
  let resolveSeq = 0;
  let searchSeq = 0;

  async function resolveAll(forceRefresh = false): Promise<void> {
    const allIds = store.draft.value.rows.map((r) => r.secid).slice(0, 25);
    const needed = forceRefresh ? allIds : allIds.filter((id) => !specs.value[id]);
    if (needed.length === 0) return;

    const seq = ++resolveSeq;
    loading.value = true;
    errorText.value = "";
    try {
      const url = `/api/sandbox/resolve?secids=${encodeURIComponent(needed.join(","))}&refresh=${forceRefresh ? "1" : "0"}`;
      const res = await apiRequestJson<SandboxResolveResponse>(url, { timeoutMs: 12_000 });
      if (seq !== resolveSeq) return;
      specs.value = { ...specs.value, ...res.specs };
      asOfDate.value = res.asOfDate;
      spotUsdRub.value = res.spotUsdRub;
      spotGoldRubPerGram.value = res.spotGoldRubPerGram;
      spotKeyRatePercent.value = res.keyRatePercent;
      const nextMissing = { ...knownMissing.value };
      for (const id of Object.keys(res.specs)) delete nextMissing[id];
      for (const id of res.missingSecids) nextMissing[id] = true;
      knownMissing.value = nextMissing;
      stale.value = res.stale;
    } catch (err) {
      if (seq === resolveSeq) errorText.value = (err as Error).message || "Ошибка загрузки котировок";
    } finally {
      if (seq === resolveSeq) loading.value = false;
    }
  }

  async function searchTickers(query: string): Promise<void> {
    const q = query.trim();
    if (q.length < 2) {
      searchResults.value = [];
      return;
    }
    const seq = ++searchSeq;
    searching.value = true;
    try {
      const res = await apiRequestJson<{ items: SandboxSearchItem[] }>(
        `/api/sandbox/search?q=${encodeURIComponent(q)}`,
        { timeoutMs: 8_000 },
      );
      if (seq === searchSeq) searchResults.value = res.items;
    } catch {
      if (seq === searchSeq) searchResults.value = [];
    } finally {
      if (seq === searchSeq) searching.value = false;
    }
  }

  async function hydrateFromProfileIfDefault(): Promise<void> {
    if (typeof localStorage !== "undefined" && localStorage.getItem("invest_sandbox_draft_v1")) return;
    try {
      const res = await apiRequestJson<{
        source?: string;
        locked?: boolean;
        profile?: { capitalRub?: number; horizonYears?: number };
      }>("/api/profile", { timeoutMs: 3_000 });
      if (res.locked || res.source === "fallback" || !res.profile) return;
      const patch: Record<string, number> = {};
      if (typeof res.profile.capitalRub === "number" && res.profile.capitalRub > 0) {
        patch.capitalRub = res.profile.capitalRub;
      }
      if (typeof res.profile.horizonYears === "number" && res.profile.horizonYears >= 1) {
        patch.horizonYears = res.profile.horizonYears;
      }
      if (Object.keys(patch).length > 0) store.updateParams(patch);
    } catch { /* silent fallback to neutral defaults */ }
  }

  const missingSecids = computed(() =>
    store.draft.value.rows.map((r) => r.secid).filter((id) => knownMissing.value[id]),
  );

  watch(
    () => store.draft.value.rows.map((r) => r.secid).join(","),
    () => { void resolveAll(false); },
  );

  onMounted(() => {
    void hydrateFromProfileIfDefault();
    void resolveAll(false);
  });

  const simResult = computed<SandboxSimResult>(() => {
    const d = store.draft.value;
    return simulateSandboxPortfolio({
      asOfDate: asOfDate.value,
      horizonYears: d.horizonYears,
      capitalRub: d.capitalRub,
      iisOpenYear: d.iisOpenYear,
      reinvestMode: d.reinvestMode,
      taxScaleMode: d.taxScaleMode,
      macro: {
        preset: d.macroPreset,
        customFxCagrPercent: d.customFxCagrPercent,
        customXauUsdCagrPercent: d.customXauUsdCagrPercent,
        spotUsdRub: spotUsdRub.value,
        spotGoldRubPerGram: spotGoldRubPerGram.value,
        spotKeyRatePercent: spotKeyRatePercent.value,
        terminalKeyRatePercent: 8.0,
        rateHalfLifeYears: 2.0,
        inflationRubPercent: 4.4,
      },
      rows: d.rows,
      specs: specs.value,
    });
  });

  return {
    ...store,
    specs,
    asOfDate,
    spotUsdRub,
    spotGoldRubPerGram,
    spotKeyRatePercent,
    missingSecids,
    stale,
    loading,
    errorText,
    searchResults,
    searching,
    simResult,
    resolveAll,
    searchTickers,
  };
}
