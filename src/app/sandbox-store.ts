/**
 * @fileoverview Cross-tab reactive store for Model Portfolio Sandbox ("Песочница").
 * Persists only user draft intents (weights, secids, parameters) in localStorage;
 * live prices and coupon schedules are always fetched fresh from /api/sandbox/resolve.
 */

import { computed, ref, watch } from "vue";
import type { Allocation } from "@shared/advisor-types";
import {
  DEFAULT_KEY_RATE_POINTS, KEY_RATE_POINT_COUNT, normalizeKeyRatePoints,
  type KeyRateForecastPoint, type KeyRatePresetId,
} from "@shared/key-rate-curve";
import type {
  MacroPresetId,
  SandboxAccount,
  SandboxDraftRow,
  SandboxReinvestMode,
  SandboxTaxScaleMode,
} from "@shared/sandbox-types";
import {
  seedKeyRateForecastIfEmpty, setKeyRateForecast, useKeyRateForecastStore,
} from "./key-rate-forecast-store";

export const SANDBOX_STORAGE_KEY = "invest_sandbox_draft_v2";
export const MAX_SANDBOX_ROWS = 25;

export interface SandboxDraftState {
  capitalRub: number;
  horizonYears: number;
  iisOpenYear: number;
  reinvestMode: SandboxReinvestMode;
  taxScaleMode: SandboxTaxScaleMode;
  customKeyRatePercent: number | null;
  keyRatePreset: KeyRatePresetId;
  customKeyRatePoints: KeyRateForecastPoint[];
  macroPreset: MacroPresetId;
  customFxCagrPercent: number;
  customXauUsdCagrPercent: number;
  rows: SandboxDraftRow[];
}

export const PLAN_V24_SANDBOX_ROWS: readonly SandboxDraftRow[] = [
  { secid: "LQDT", weightPercent: 60, account: "iis3" },
  { secid: "SU26242RMFS6", weightPercent: 5, account: "iis3" },
  { secid: "SU26239RMFS2", weightPercent: 5, account: "iis3" },
  { secid: "OBLG", weightPercent: 20, account: "iis3" },
  { secid: "RU000A105SG2", weightPercent: 5, account: "iis3" },
  { secid: "GLDRUB_TOM", weightPercent: 5, account: "bs" },
];

export function defaultSandboxState(): SandboxDraftState {
  return {
    capitalRub: 1_000_000,
    horizonYears: 5,
    iisOpenYear: 2026,
    reinvestMode: "fdm_curve",
    taxScaleMode: "2026_13_15",
    customKeyRatePercent: null,
    keyRatePreset: "base",
    customKeyRatePoints: DEFAULT_KEY_RATE_POINTS.map((p) => ({ ...p })),
    macroPreset: "hist_10y",
    customFxCagrPercent: 2.52,
    customXauUsdCagrPercent: 12.31,
    rows: PLAN_V24_SANDBOX_ROWS.map((r) => ({ ...r })),
  };
}

export function normalizeSandboxWeights(rows: SandboxDraftRow[]): SandboxDraftRow[] {
  const sum = rows.reduce((s, r) => s + Math.max(0, r.weightPercent), 0);
  if (sum <= 0 || rows.length === 0) return rows;
  const scaled = rows.map((r) => ({
    ...r,
    weightPercent: Math.round((Math.max(0, r.weightPercent) / sum) * 200) / 2,
  }));
  const newSum = scaled.reduce((s, r) => s + r.weightPercent, 0);
  const diff = Math.round((100 - newSum) * 2) / 2;
  if (diff !== 0) {
    let bestIdx = 0;
    for (let i = 1; i < scaled.length; i += 1) {
      if (scaled[i]!.weightPercent > scaled[bestIdx]!.weightPercent) bestIdx = i;
    }
    scaled[bestIdx]!.weightPercent = Math.max(0, Math.round((scaled[bestIdx]!.weightPercent + diff) * 2) / 2);
  }
  return scaled;
}

export function buildRowsFromAllocation(
  allocation: Allocation,
  capitalRub: number,
  iisRub: number,
): SandboxDraftRow[] {
  const bsBudgetPct = capitalRub > 0 ? Math.max(0, ((capitalRub - Math.max(0, iisRub)) / capitalRub) * 100) : 0;
  let bsUsed = 0;
  const rows: SandboxDraftRow[] = [];
  const pushRow = (secid: string, weight: number, account: SandboxAccount): void => {
    const w = Math.round(weight * 2) / 2;
    if (w <= 0) return;
    const prev = rows.find((r) => r.secid === secid);
    if (prev) prev.weightPercent += w;
    else rows.push({ secid, weightPercent: w, account });
  };

  if (allocation.money_market > 0) pushRow("LQDT", allocation.money_market, "iis3");
  if (allocation.bank_deposits > 0) {
    pushRow(allocation.money_market > 0 ? "SBMM" : "LQDT", allocation.bank_deposits, "bs");
    bsUsed += allocation.bank_deposits;
  }
  if (allocation.ofz_pd_ladder > 0) {
    const half = Math.round((allocation.ofz_pd_ladder / 2) * 2) / 2;
    pushRow("SU26242RMFS6", half, "iis3");
    pushRow("SU26239RMFS2", allocation.ofz_pd_ladder - half, "iis3");
  }
  if (allocation.corporate_bonds > 0) pushRow("OBLG", allocation.corporate_bonds, "iis3");
  if (allocation.replacement_bonds > 0) pushRow("RU000A105SG2", allocation.replacement_bonds, "iis3");
  if (allocation.index_equities > 0) pushRow("SBMX", allocation.index_equities, "iis3");
  if (allocation.gold > 0) {
    const useSpot = bsBudgetPct - bsUsed >= allocation.gold - 0.5;
    pushRow(useSpot ? "GLDRUB_TOM" : "GOLD", allocation.gold, useSpot ? "bs" : "iis3");
    if (useSpot) bsUsed += allocation.gold;
  }

  for (const id of ["OBLG", "LQDT"]) {
    const row = rows.find((r) => r.secid === id && r.account === "iis3");
    if (row && bsUsed + row.weightPercent <= bsBudgetPct + 1) {
      row.account = "bs";
      bsUsed += row.weightPercent;
    }
  }
  return rows;
}

function loadDraft(): SandboxDraftState {
  const def = defaultSandboxState();
  try {
    if (typeof localStorage === "undefined") return def;
    const raw = localStorage.getItem(SANDBOX_STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<SandboxDraftState>;
    if (!Array.isArray(parsed.rows)) return def;
    const legacyRate = typeof parsed.customKeyRatePercent === "number"
      && Number.isFinite(parsed.customKeyRatePercent)
      && parsed.customKeyRatePercent >= 0 && parsed.customKeyRatePercent <= 50
      ? parsed.customKeyRatePercent : null;
    const normPoints = Array.isArray(parsed.customKeyRatePoints)
      ? normalizeKeyRatePoints(parsed.customKeyRatePoints) : null;
    let points = normPoints && normPoints.length === 3 ? normPoints : null;
    let preset: KeyRatePresetId | null = parsed.keyRatePreset === "base" || parsed.keyRatePreset === "flat"
      || parsed.keyRatePreset === "tight" || parsed.keyRatePreset === "fast_cut"
      || parsed.keyRatePreset === "custom" ? parsed.keyRatePreset : null;
    if (!points && legacyRate !== null) {
      points = [12, 24, 36].map((months) => ({ months, ratePercent: legacyRate }));
      preset = "custom";
    }
    if (!points) points = DEFAULT_KEY_RATE_POINTS.map((p) => ({ ...p }));
    if (!preset) preset = "base";
    const legacyKeyRatePercent = !normPoints && legacyRate !== null ? null : legacyRate;
    return {
      capitalRub: typeof parsed.capitalRub === "number" && parsed.capitalRub >= 0 ? parsed.capitalRub : def.capitalRub,
      horizonYears: typeof parsed.horizonYears === "number" && parsed.horizonYears >= 1 ? parsed.horizonYears : def.horizonYears,
      iisOpenYear: typeof parsed.iisOpenYear === "number" ? parsed.iisOpenYear : def.iisOpenYear,
      reinvestMode: parsed.reinvestMode === "none" || parsed.reinvestMode === "target_roll" ? parsed.reinvestMode : "fdm_curve",
      taxScaleMode: parsed.taxScaleMode === "2027_363fz" ? "2027_363fz" : "2026_13_15",
      customKeyRatePercent: legacyKeyRatePercent,
      keyRatePreset: preset,
      customKeyRatePoints: points,
      macroPreset: parsed.macroPreset ?? "hist_10y",
      customFxCagrPercent: typeof parsed.customFxCagrPercent === "number" ? parsed.customFxCagrPercent : def.customFxCagrPercent,
      customXauUsdCagrPercent: typeof parsed.customXauUsdCagrPercent === "number" ? parsed.customXauUsdCagrPercent : def.customXauUsdCagrPercent,
      rows: parsed.rows
        .filter((r) => typeof r?.secid === "string" && r.secid.trim().length > 0)
        .map((r) => ({
          secid: r.secid.trim().toUpperCase(),
          weightPercent: typeof r.weightPercent === "number" ? Math.max(0, Math.min(100, r.weightPercent)) : 0,
          account: r.account === "bs" ? "bs" : "iis3",
        })),
    };
  } catch {
    return def;
  }
}

const draft = ref<SandboxDraftState>(loadDraft());
const portfolioMode = ref<"live" | "sandbox">("live");

// Этап 2: общий стор прогноза КС («Песочница» ↔ «Облигации»). Только пресет и
// точки — USD/золото (В3) и customKeyRatePercent не трогаются.
seedKeyRateForecastIfEmpty({ preset: draft.value.keyRatePreset, points: draft.value.customKeyRatePoints });
let syncingForecastFromShared = false;
watch(useKeyRateForecastStore(), (forecast) => {
  if (forecast.points.length !== KEY_RATE_POINT_COUNT) return;
  syncingForecastFromShared = true;
  draft.value = {
    ...draft.value,
    keyRatePreset: forecast.preset,
    customKeyRatePoints: forecast.points.map((p) => ({ ...p })),
  };
  saveDraft();
  syncingForecastFromShared = false;
}, { immediate: true });

function saveDraft(): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(SANDBOX_STORAGE_KEY, JSON.stringify(draft.value));
  } catch { /* ignore quota */ }
}

export function useSandboxStore() {
  const secidSet = computed(() => new Set(draft.value.rows.map((r) => r.secid)));

  const updateParams = (patch: Partial<Omit<SandboxDraftState, "rows">>): void => {
    draft.value = { ...draft.value, ...patch };
    saveDraft();
    if (!syncingForecastFromShared && (patch.keyRatePreset !== undefined || patch.customKeyRatePoints !== undefined)) {
      setKeyRateForecast({ preset: draft.value.keyRatePreset, points: draft.value.customKeyRatePoints });
    }
  };

  function addTicker(secidRaw: string, preferredAccount?: SandboxAccount): "added" | "exists" | "limit" {
    const secid = secidRaw.trim().toUpperCase();
    if (!secid || draft.value.rows.some((r) => r.secid === secid)) return "exists";
    if (draft.value.rows.length >= MAX_SANDBOX_ROWS) return "limit";
    const rem = Math.max(0, 100 - draft.value.rows.reduce((s, r) => s + r.weightPercent, 0));
    const weight = rem >= 1 && rem <= 25 ? Math.round(rem * 2) / 2 : 5;
    const account: SandboxAccount = preferredAccount ?? (secid === "GLDRUB_TOM" ? "bs" : "iis3");
    draft.value.rows = [...draft.value.rows, { secid, weightPercent: weight, account }];
    saveDraft();
    return "added";
  }

  const removeTicker = (secid: string): void => {
    draft.value.rows = draft.value.rows.filter((r) => r.secid !== secid);
    saveDraft();
  };

  const setRowWeight = (secid: string, weightPercent: number): void => {
    const clamped = Math.max(0, Math.min(100, Math.round(weightPercent * 2) / 2));
    draft.value.rows = draft.value.rows.map((r) => (r.secid === secid ? { ...r, weightPercent: clamped } : r));
    saveDraft();
  };

  const setRowAccount = (secid: string, account: SandboxAccount): void => {
    draft.value.rows = draft.value.rows.map((r) => (r.secid === secid ? { ...r, account } : r));
    saveDraft();
  };

  const applyPresetV24 = (): void => {
    draft.value.rows = PLAN_V24_SANDBOX_ROWS.map((r) => ({ ...r }));
    saveDraft();
  };

  const normalizeWeights = (): void => {
    draft.value.rows = normalizeSandboxWeights(draft.value.rows);
    saveDraft();
  };

  const clearRows = (): void => {
    draft.value.rows = [];
    saveDraft();
  };

  function syncFromAdvisor(params: {
    allocation: Allocation;
    capitalRub: number;
    iisRub: number;
    horizonYears: number;
    iisOpenYear: number;
    reinvestMode: SandboxReinvestMode;
    keyRatePercent: number;
  }): void {
    draft.value = {
      ...draft.value,
      capitalRub: Math.max(0, params.capitalRub),
      horizonYears: Math.max(5, Math.min(15, Math.round(params.horizonYears))),
      iisOpenYear: params.iisOpenYear,
      reinvestMode: params.reinvestMode,
      customKeyRatePercent: params.keyRatePercent,
      rows: buildRowsFromAllocation(params.allocation, params.capitalRub, params.iisRub),
    };
    saveDraft();
  }

  return {
    draft, portfolioMode, secidSet, updateParams, addTicker, removeTicker, setRowWeight, setRowAccount,
    applyPresetV24, normalizeWeights, clearRows, syncFromAdvisor,
    setPortfolioMode: (mode: "live" | "sandbox"): void => { portfolioMode.value = mode; },
  };
}
