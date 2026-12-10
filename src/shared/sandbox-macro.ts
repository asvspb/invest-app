/**
 * @fileoverview Two-factor FX (USD/RUB) & Gold (XAU/USD) macro trajectories for Sandbox.
 * Calibrated from CBR monthly history (docs/consensus/data/backtest-monthly-raw.csv, 2005-12..2026-10).
 * // shortcut: TD-46 — исторические CAGR пресеты зафиксированы по срезу 2005–2026 без автопересчёта из БД → docs/tech-debt.md
 */

import type { MacroPresetId, SandboxMacroConfig, SandboxMacroSummary } from "./sandbox-types";

export const TROY_OUNCE_GRAMS = 31.1034768;
const MIN_CUSTOM_CAGR = -20;
const MAX_CUSTOM_CAGR = 40;

export interface MacroPresetDef {
  labelRu: string;
  fxCagrPercent: number;
  xauUsdCagrPercent: number;
}

export const SANDBOX_MACRO_PRESETS: Record<Exclude<MacroPresetId, "custom">, MacroPresetDef> = {
  hist_10y: {
    labelRu: "История 10 лет ЦБ (2016–2026)",
    fxCagrPercent: 2.52,
    xauUsdCagrPercent: 12.31,
  },
  hist_15y: {
    labelRu: "История 15 лет ЦБ (2011–2026)",
    fxCagrPercent: 6.84,
    xauUsdCagrPercent: 5.80,
  },
  hist_20y: {
    labelRu: "История 20 лет ЦБ (2006–2026)",
    fxCagrPercent: 5.68,
    xauUsdCagrPercent: 10.02,
  },
  ppp_parity: {
    labelRu: "Макро-паритет инфляций (§6.1)",
    fxCagrPercent: 1.85,
    xauUsdCagrPercent: 3.94,
  },
};

function clampCagr(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(MAX_CUSTOM_CAGR, Math.max(MIN_CUSTOM_CAGR, value));
}

export function resolveMacroRates(config: SandboxMacroConfig): {
  labelRu: string;
  fxCagrPercent: number;
  xauUsdCagrPercent: number;
  goldRubCagrPercent: number;
} {
  if (config.preset === "custom") {
    const fxCagrPercent = clampCagr(config.customFxCagrPercent, 2.52);
    const xauUsdCagrPercent = clampCagr(config.customXauUsdCagrPercent, 5.0);
    const goldRubCagrPercent = ((1 + fxCagrPercent / 100) * (1 + xauUsdCagrPercent / 100) - 1) * 100;
    return { labelRu: "Свой прогноз (% годовых)", fxCagrPercent, xauUsdCagrPercent, goldRubCagrPercent };
  }
  const def = SANDBOX_MACRO_PRESETS[config.preset];
  const goldRubCagrPercent = ((1 + def.fxCagrPercent / 100) * (1 + def.xauUsdCagrPercent / 100) - 1) * 100;
  return { ...def, goldRubCagrPercent };
}

export function fxMultiplierAt(config: SandboxMacroConfig, years: number): number {
  const { fxCagrPercent } = resolveMacroRates(config);
  return Math.pow(1 + fxCagrPercent / 100, Math.max(0, years));
}

export function goldRubMultiplierAt(config: SandboxMacroConfig, years: number): number {
  const { goldRubCagrPercent } = resolveMacroRates(config);
  return Math.pow(1 + goldRubCagrPercent / 100, Math.max(0, years));
}

export function buildMacroSummary(config: SandboxMacroConfig, horizonYears: number): SandboxMacroSummary {
  const rates = resolveMacroRates(config);
  const safeH = Math.max(0, horizonYears);
  const safeUsd = config.spotUsdRub > 0 ? config.spotUsdRub : 80;
  const safeGold = config.spotGoldRubPerGram > 0 ? config.spotGoldRubPerGram : 10_000;
  const endUsdRub = safeUsd * fxMultiplierAt(config, safeH);
  const endGoldRubPerGram = safeGold * goldRubMultiplierAt(config, safeH);
  const spotXauUsdPerOz = (safeGold / safeUsd) * TROY_OUNCE_GRAMS;
  const endXauUsdPerOz = spotXauUsdPerOz * Math.pow(1 + rates.xauUsdCagrPercent / 100, safeH);
  return {
    preset: config.preset,
    labelRu: rates.labelRu,
    fxCagrPercent: Number(rates.fxCagrPercent.toFixed(2)),
    xauUsdCagrPercent: Number(rates.xauUsdCagrPercent.toFixed(2)),
    goldRubCagrPercent: Number(rates.goldRubCagrPercent.toFixed(4)),
    endUsdRub: Number(endUsdRub.toFixed(2)),
    endGoldRubPerGram: Number(endGoldRubPerGram.toFixed(2)),
    spotXauUsdPerOz: Number(spotXauUsdPerOz.toFixed(2)),
    endXauUsdPerOz: Number(endXauUsdPerOz.toFixed(2)),
  };
}
