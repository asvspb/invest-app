/**
 * @fileoverview Cross-tab reactive store for Model Portfolio Sandbox ("Песочница").
 * Persists only user draft intents (weights, secids, parameters) in localStorage;
 * live prices and coupon schedules are always fetched fresh from /api/sandbox/resolve.
 */

import { computed, ref } from "vue";
import type {
  MacroPresetId,
  SandboxAccount,
  SandboxDraftRow,
  SandboxReinvestMode,
  SandboxTaxScaleMode,
} from "@shared/sandbox-types";

const STORAGE_KEY = "invest_sandbox_draft_v1";
export const MAX_SANDBOX_ROWS = 25;

export interface SandboxDraftState {
  capitalRub: number;
  horizonYears: number;
  iisOpenYear: number;
  reinvestMode: SandboxReinvestMode;
  taxScaleMode: SandboxTaxScaleMode;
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
  { secid: "GOLD", weightPercent: 5, account: "iis3" },
  { secid: "GLDRUB_TOM", weightPercent: 5, account: "bs" },
];

export function defaultSandboxState(): SandboxDraftState {
  return {
    capitalRub: 1_000_000,
    horizonYears: 4,
    iisOpenYear: 2026,
    reinvestMode: "fdm_curve",
    taxScaleMode: "2026_13_15",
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

function loadDraft(): SandboxDraftState {
  const def = defaultSandboxState();
  try {
    if (typeof localStorage === "undefined") return def;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<SandboxDraftState>;
    if (!Array.isArray(parsed.rows)) return def;
    return {
      capitalRub: typeof parsed.capitalRub === "number" && parsed.capitalRub >= 0 ? parsed.capitalRub : def.capitalRub,
      horizonYears: typeof parsed.horizonYears === "number" && parsed.horizonYears >= 1 ? parsed.horizonYears : def.horizonYears,
      iisOpenYear: typeof parsed.iisOpenYear === "number" ? parsed.iisOpenYear : def.iisOpenYear,
      reinvestMode: parsed.reinvestMode === "none" ? "none" : "fdm_curve",
      taxScaleMode: parsed.taxScaleMode === "2027_363fz" ? "2027_363fz" : "2026_13_15",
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

function saveDraft(): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY, JSON.stringify(draft.value));
  } catch { /* ignore quota */ }
}

export function useSandboxStore() {
  const secidSet = computed(() => new Set(draft.value.rows.map((r) => r.secid)));

  function updateParams(patch: Partial<Omit<SandboxDraftState, "rows">>): void {
    draft.value = { ...draft.value, ...patch };
    saveDraft();
  }

  function addTicker(secidRaw: string, preferredAccount?: SandboxAccount): "added" | "exists" | "limit" {
    const secid = secidRaw.trim().toUpperCase();
    if (!secid) return "exists";
    if (draft.value.rows.some((r) => r.secid === secid)) return "exists";
    if (draft.value.rows.length >= MAX_SANDBOX_ROWS) return "limit";
    const curSum = draft.value.rows.reduce((s, r) => s + r.weightPercent, 0);
    const rem = Math.max(0, 100 - curSum);
    const weight = rem >= 1 && rem <= 25 ? Math.round(rem * 2) / 2 : 5;
    const account: SandboxAccount = preferredAccount ?? (secid === "GLDRUB_TOM" ? "bs" : "iis3");
    draft.value.rows = [...draft.value.rows, { secid, weightPercent: weight, account }];
    saveDraft();
    return "added";
  }

  function removeTicker(secid: string): void {
    draft.value.rows = draft.value.rows.filter((r) => r.secid !== secid);
    saveDraft();
  }

  function setRowWeight(secid: string, weightPercent: number): void {
    const clamped = Math.max(0, Math.min(100, Math.round(weightPercent * 2) / 2));
    draft.value.rows = draft.value.rows.map((r) => (r.secid === secid ? { ...r, weightPercent: clamped } : r));
    saveDraft();
  }

  function setRowAccount(secid: string, account: SandboxAccount): void {
    draft.value.rows = draft.value.rows.map((r) => (r.secid === secid ? { ...r, account } : r));
    saveDraft();
  }

  function applyPresetV24(): void {
    draft.value.rows = PLAN_V24_SANDBOX_ROWS.map((r) => ({ ...r }));
    saveDraft();
  }

  function normalizeWeights(): void {
    draft.value.rows = normalizeSandboxWeights(draft.value.rows);
    saveDraft();
  }

  function clearRows(): void {
    draft.value.rows = [];
    saveDraft();
  }

  function setPortfolioMode(mode: "live" | "sandbox"): void {
    portfolioMode.value = mode;
  }

  return {
    draft, portfolioMode, secidSet, updateParams, addTicker, removeTicker,
    setRowWeight, setRowAccount, applyPresetV24, normalizeWeights, clearRows, setPortfolioMode,
  };
}
