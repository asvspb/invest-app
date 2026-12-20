/**
 * @fileoverview Composable for Model Portfolio Sandbox: loads live ticker specs once
 * on basket change, hydrates optional /api/profile defaults, and runs synchronous simulation.
 */

import { computed, onMounted, ref, watch } from "vue";
import { apiRequestJson } from "../api-client";
import { SANDBOX_STORAGE_KEY, useSandboxStore, type SandboxDraftState } from "../sandbox-store";
import { simulateSandboxPortfolio } from "@shared/sandbox-sim";
import { resolveSandboxKeyRatePoints } from "@shared/sandbox-macro";
import type {
  SandboxResolveResponse,
  SandboxSearchItem,
  SandboxSecuritySpec,
  SandboxSimInput,
  SandboxSimResult,
} from "@shared/sandbox-types";

async function fetchResolveSpecs(secids: string[], forceRefresh: boolean): Promise<SandboxResolveResponse> {
  const url = `/api/sandbox/resolve?secids=${encodeURIComponent(secids.join(","))}&refresh=${forceRefresh ? "1" : "0"}`;
  return apiRequestJson<SandboxResolveResponse>(url, { timeoutMs: 12_000 });
}

async function fetchSearchItems(query: string): Promise<SandboxSearchItem[]> {
  const res = await apiRequestJson<{ items: SandboxSearchItem[] }>(
    `/api/sandbox/search?q=${encodeURIComponent(query)}`,
    { timeoutMs: 8_000 },
  );
  return res.items;
}

async function fetchProfileCapital(): Promise<number | null> {
  if (typeof localStorage !== "undefined" && localStorage.getItem(SANDBOX_STORAGE_KEY)) return null;
  try {
    const res = await apiRequestJson<{
      source?: string;
      locked?: boolean;
      profile?: { capitalRub?: number };
    }>("/api/profile", { timeoutMs: 3_000 });
    if (res.locked || res.source === "fallback" || !res.profile) return null;
    return typeof res.profile.capitalRub === "number" && res.profile.capitalRub > 0 ? res.profile.capitalRub : null;
  } catch {
    return null;
  }
}

function buildSandboxInput(
  d: SandboxDraftState,
  asOfDate: string,
  spotUsdRub: number,
  spotGoldRubPerGram: number,
  effectiveKeyRate: number,
  specs: Record<string, SandboxSecuritySpec>,
): SandboxSimInput {
  const points = resolveSandboxKeyRatePoints(effectiveKeyRate, d.keyRatePreset, d.customKeyRatePoints);
  const terminalKeyRatePercent = points[points.length - 1]?.ratePercent ?? 8.0;
  return {
    asOfDate,
    horizonYears: d.horizonYears,
    capitalRub: d.capitalRub,
    iisOpenYear: d.iisOpenYear,
    reinvestMode: d.reinvestMode,
    taxScaleMode: d.taxScaleMode,
    entryMode: d.entryMode,
    macro: {
      preset: d.macroPreset,
      customFxCagrPercent: d.customFxCagrPercent,
      customXauUsdCagrPercent: d.customXauUsdCagrPercent,
      spotUsdRub,
      spotGoldRubPerGram,
      spotKeyRatePercent: effectiveKeyRate,
      terminalKeyRatePercent,
      rateHalfLifeYears: 2.0,
      keyRatePoints: points,
      inflationRubPercent: 4.4,
    },
    rows: d.rows,
    specs,
  };
}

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
      const res = await fetchResolveSpecs(needed, forceRefresh);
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
    if (q.length < 2) { searchResults.value = []; return; }
    const seq = ++searchSeq;
    searching.value = true;
    try {
      const items = await fetchSearchItems(q);
      if (seq === searchSeq) searchResults.value = items;
    } catch {
      if (seq === searchSeq) searchResults.value = [];
    } finally {
      if (seq === searchSeq) searching.value = false;
    }
  }

  const missingSecids = computed(() =>
    store.draft.value.rows.map((r) => r.secid).filter((id) => knownMissing.value[id]),
  );
  const effectiveKeyRate = computed(() => store.draft.value.customKeyRatePercent ?? spotKeyRatePercent.value);
  const simInput = computed<SandboxSimInput>(() =>
    buildSandboxInput(store.draft.value, asOfDate.value, spotUsdRub.value, spotGoldRubPerGram.value, effectiveKeyRate.value, specs.value),
  );
  const simResult = computed<SandboxSimResult>(() => simulateSandboxPortfolio(simInput.value));
  const lumpSumCompare = computed<{ deltaNetRub: number; deltaCagrPp: number } | null>(() => {
    const draft = store.draft.value;
    const stagedCount = simResult.value.entryPlan?.stagedSecids.length ?? 0;
    if (draft.entryMode === "lump_sum" || stagedCount === 0) return null;
    const lump = simulateSandboxPortfolio(
      buildSandboxInput(
        { ...draft, entryMode: "lump_sum" }, asOfDate.value, spotUsdRub.value,
        spotGoldRubPerGram.value, effectiveKeyRate.value, specs.value,
      ),
    );
    return {
      deltaNetRub: simResult.value.netFinalRub - lump.netFinalRub,
      deltaCagrPp: simResult.value.nominalCagrNetPercent - lump.nominalCagrNetPercent,
    };
  });

  watch(() => store.draft.value.rows.map((r) => r.secid).join(","), () => { void resolveAll(false); });
  onMounted(() => {
    void fetchProfileCapital().then((cap) => { if (cap !== null) store.updateParams({ capitalRub: cap }); });
    void resolveAll(false);
  });

  return {
    ...store, specs, asOfDate, spotUsdRub, spotGoldRubPerGram, spotKeyRatePercent, effectiveKeyRate,
    missingSecids, stale, loading, errorText, searchResults, searching, simInput, simResult, lumpSumCompare,
    resolveAll, searchTickers,
  };
}
