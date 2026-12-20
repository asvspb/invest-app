/**
 * @fileoverview Чистая санитизация черновика «Модельного конструктора» (песочницы).
 * Единый SSOT валидации для localStorage-черновика и сохранённых эталонов.
 */

import {
  DEFAULT_KEY_RATE_POINTS, KEY_RATE_POINT_COUNT, normalizeKeyRatePoints,
  type KeyRateForecastPoint, type KeyRatePresetId,
} from "./key-rate-curve";
import type {
  MacroPresetId, SandboxAccount, SandboxDraftRow, SandboxEntryMode, SandboxReinvestMode, SandboxTaxScaleMode,
} from "./sandbox-types";

export const MAX_SANDBOX_ROWS = 25;
export const MIN_HORIZON_YEARS = 1;
export const MAX_HORIZON_YEARS = 15;
export const MIN_IIS_OPEN_YEAR = 2024;
export const MAX_IIS_OPEN_YEAR = 2035;
export const MIN_CUSTOM_KEY_RATE = 0;
export const MAX_CUSTOM_KEY_RATE = 50;
export const MIN_MACRO_CAGR = -20;
export const MAX_MACRO_CAGR = 40;
const LEGACY_KEY_RATE_MONTHS = [12, 24, 36] as const;
const WEIGHT_STEP = 2;

export interface SandboxDraftState {
  capitalRub: number;
  horizonYears: number;
  iisOpenYear: number;
  reinvestMode: SandboxReinvestMode;
  taxScaleMode: SandboxTaxScaleMode;
  entryMode: SandboxEntryMode;
  customKeyRatePercent: number | null;
  keyRatePreset: KeyRatePresetId;
  customKeyRatePoints: KeyRateForecastPoint[];
  macroPreset: MacroPresetId;
  customFxCagrPercent: number;
  customXauUsdCagrPercent: number;
  rows: SandboxDraftRow[];
}

export type SandboxDraftParams = Omit<SandboxDraftState, "rows">;

export const PLAN_V24_SANDBOX_ROWS: readonly SandboxDraftRow[] = [
  { secid: "LQDT", weightPercent: 60, account: "iis3" },
  { secid: "SU26242RMFS6", weightPercent: 5, account: "iis3" },
  { secid: "SU26239RMFS2", weightPercent: 5, account: "iis3" },
  { secid: "OBLG", weightPercent: 20, account: "iis3" },
  { secid: "RU000A105SG2", weightPercent: 5, account: "iis3" },
  { secid: "GLDRUB_TOM", weightPercent: 5, account: "bs" },
];

export function defaultSandboxParams(): SandboxDraftParams {
  return {
    capitalRub: 1_000_000,
    horizonYears: 5,
    iisOpenYear: 2026,
    reinvestMode: "fdm_curve",
    taxScaleMode: "2026_13_15",
    entryMode: "lump_sum",
    customKeyRatePercent: null,
    keyRatePreset: "base",
    customKeyRatePoints: DEFAULT_KEY_RATE_POINTS.map((p) => ({ ...p })),
    macroPreset: "hist_10y",
    customFxCagrPercent: 2.52,
    customXauUsdCagrPercent: 12.31,
  };
}

export function defaultSandboxState(): SandboxDraftState {
  return { ...defaultSandboxParams(), rows: PLAN_V24_SANDBOX_ROWS.map((r) => ({ ...r })) };
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export function sanitizeSandboxRows(raw: unknown): SandboxDraftRow[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SandboxDraftRow[] = [];
  for (const item of raw) {
    if (out.length >= MAX_SANDBOX_ROWS) break;
    if (!isPlainObject(item) || typeof item.secid !== "string") continue;
    const secid = item.secid.trim().toUpperCase();
    if (!secid || seen.has(secid)) continue;
    seen.add(secid);
    const weightPercent = isFiniteNumber(item.weightPercent)
      ? clamp(Math.round(item.weightPercent * WEIGHT_STEP) / WEIGHT_STEP, 0, 100) : 0;
    const account: SandboxAccount = item.account === "bs" ? "bs" : "iis3";
    out.push({ secid, weightPercent, account });
  }
  return out;
}

const KEY_RATE_PRESET_IDS: readonly string[] = ["base", "flat", "tight", "fast_cut", "custom"];
const MACRO_PRESET_IDS: readonly MacroPresetId[] = ["hist_10y", "hist_15y", "hist_20y", "ppp_parity", "custom"];
const ENTRY_MODE_IDS: readonly SandboxEntryMode[] = ["lump_sum", "auto_adaptive", "auto_balanced", "auto_peak", "split_50_50", "dca_4q"];

function parseKeyRatePreset(value: unknown): KeyRatePresetId | null {
  return typeof value === "string" && KEY_RATE_PRESET_IDS.includes(value) ? value as KeyRatePresetId : null;
}

function parseMacroPreset(value: unknown, fallback: MacroPresetId): MacroPresetId {
  return MACRO_PRESET_IDS.find((id) => id === value) ?? fallback;
}

function parseKeyRatePoints(raw: unknown): KeyRateForecastPoint[] | null {
  if (!Array.isArray(raw)) return null;
  const valid = raw.filter((p): p is KeyRateForecastPoint =>
    isPlainObject(p) && isFiniteNumber(p.months) && isFiniteNumber(p.ratePercent));
  const normalized = normalizeKeyRatePoints(valid);
  return normalized.length === KEY_RATE_POINT_COUNT ? normalized : null;
}

export function sanitizeSandboxParams(
  raw: unknown,
  fallback: SandboxDraftParams = defaultSandboxParams(),
): SandboxDraftParams {
  const fallbackPoints = fallback.customKeyRatePoints.map((p) => ({ ...p }));
  if (!isPlainObject(raw)) return { ...fallback, customKeyRatePoints: fallbackPoints };
  const legacyRate = isFiniteNumber(raw.customKeyRatePercent)
    && raw.customKeyRatePercent >= MIN_CUSTOM_KEY_RATE && raw.customKeyRatePercent <= MAX_CUSTOM_KEY_RATE
    ? raw.customKeyRatePercent : null;
  const normPoints = parseKeyRatePoints(raw.customKeyRatePoints);
  let points = normPoints;
  let preset = parseKeyRatePreset(raw.keyRatePreset);
  if (!points && legacyRate !== null) {
    points = LEGACY_KEY_RATE_MONTHS.map((months) => ({ months, ratePercent: legacyRate }));
    preset = "custom";
  }
  if (!points) points = fallbackPoints;
  if (!preset) preset = fallback.keyRatePreset;
  const reinvestMode: SandboxReinvestMode = raw.reinvestMode === "none" || raw.reinvestMode === "target_roll"
    || raw.reinvestMode === "fdm_curve" ? raw.reinvestMode : fallback.reinvestMode;
  const taxScaleMode: SandboxTaxScaleMode = raw.taxScaleMode === "2027_363fz" || raw.taxScaleMode === "2026_13_15"
    ? raw.taxScaleMode : fallback.taxScaleMode;
  const entryMode = ENTRY_MODE_IDS.find((id) => id === raw.entryMode) ?? fallback.entryMode;
  return {
    capitalRub: isFiniteNumber(raw.capitalRub) ? Math.max(0, raw.capitalRub) : fallback.capitalRub,
    horizonYears: isFiniteNumber(raw.horizonYears)
      ? clamp(Math.round(raw.horizonYears), MIN_HORIZON_YEARS, MAX_HORIZON_YEARS) : fallback.horizonYears,
    iisOpenYear: isFiniteNumber(raw.iisOpenYear)
      ? clamp(Math.round(raw.iisOpenYear), MIN_IIS_OPEN_YEAR, MAX_IIS_OPEN_YEAR) : fallback.iisOpenYear,
    reinvestMode,
    taxScaleMode,
    entryMode,
    customKeyRatePercent: !normPoints && legacyRate !== null ? null : legacyRate,
    keyRatePreset: preset,
    customKeyRatePoints: points,
    macroPreset: parseMacroPreset(raw.macroPreset, fallback.macroPreset),
    customFxCagrPercent: isFiniteNumber(raw.customFxCagrPercent)
      ? clamp(raw.customFxCagrPercent, MIN_MACRO_CAGR, MAX_MACRO_CAGR) : fallback.customFxCagrPercent,
    customXauUsdCagrPercent: isFiniteNumber(raw.customXauUsdCagrPercent)
      ? clamp(raw.customXauUsdCagrPercent, MIN_MACRO_CAGR, MAX_MACRO_CAGR) : fallback.customXauUsdCagrPercent,
  };
}

export function sanitizeSandboxDraft(raw: unknown): SandboxDraftState {
  const def = defaultSandboxState();
  if (!isPlainObject(raw) || !Array.isArray(raw.rows)) return def;
  return { ...sanitizeSandboxParams(raw, def), rows: sanitizeSandboxRows(raw.rows) };
}
