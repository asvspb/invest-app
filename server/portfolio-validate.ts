/**
 * @fileoverview Field validation for the portfolio ledger (spec-portfolio-iter2 §6).
 * Keeps portfolio-store.ts below the 300-line limit.
 */

import { ASSET_ORDER } from "../src/shared/advisor-portfolio";
import type { AssetClassId } from "../src/shared/advisor-types";
import type { PreserveMode, RiskProfileInput } from "../src/shared/portfolio-types";
import { StoreError } from "./portfolio-errors";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function requireText(value: unknown, field: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new StoreError(400, `${field} is required`);
  return text;
}

export function requireFinite(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new StoreError(400, `${field} must be a finite number`);
  }
  return value;
}

export function requireIsoDate(value: unknown, field: string): string {
  if (typeof value !== "string" || !ISO_DATE.test(value)) {
    throw new StoreError(400, `${field} must be YYYY-MM-DD`);
  }
  return value;
}

/** Absent, null and empty string all mean "no date"; otherwise the format is enforced. */
export function optionalIsoDate(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  return requireIsoDate(value, field);
}

export function optionalFinite(value: unknown, field: string): number | null {
  if (value === undefined || value === null) return null;
  return requireFinite(value, field);
}

/** Objects only: arrays and primitives are rejected. */
export function requireObject(value: unknown, field: string): string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new StoreError(400, `${field} must be a JSON object`);
  }
  return JSON.stringify(value);
}

export function requireAssetClass(value: unknown): AssetClassId {
  const text = requireText(value, "asset_class");
  if (!(ASSET_ORDER as readonly string[]).includes(text)) {
    throw new StoreError(400, `asset_class must be one of: ${ASSET_ORDER.join(", ")}`);
  }
  return text as AssetClassId;
}

export function optionalText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text : null;
}

const WEIGHT_SUM_TOL = 1e-4;
const BOUND_TOL = 1e-6;
const POLICY_PROFILE_NUMBERS = [
  "capitalRub", "externalCushionRub", "horizonYears", "annualNetWithdrawalRub",
  "expectedInflation", "effectiveTaxRate", "feeDrag", "dTolerance", "dBuffer",
  "maxDurationYears", "maxFxShare", "maxSingleFactorCvarShare", "maxEquityCvarShare",
] as const;

/** Policy weights: all 7 classes finite ≥ 0, Σ = 1, inside WEIGHT_BOUNDS. */
export function requirePolicyWeights(
  raw: unknown,
  bounds: Record<AssetClassId, { low: number; high: number }>,
): Record<AssetClassId, number> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new StoreError(400, "invalid_weights: must be an object");
  }
  const source = raw as Record<string, unknown>;
  const weights = {} as Record<AssetClassId, number>;
  for (const id of ASSET_ORDER) {
    const value = source[id];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      throw new StoreError(400, `invalid_weights: ${id} must be a finite non-negative number`);
    }
    weights[id] = value;
  }
  const sum = ASSET_ORDER.reduce((acc, id) => acc + weights[id], 0);
  if (Math.abs(sum - 1) > WEIGHT_SUM_TOL) {
    throw new StoreError(400, `weights_sum: Σw = ${sum.toFixed(6)} ≠ 1`);
  }
  for (const id of ASSET_ORDER) {
    const bound = bounds[id];
    if (weights[id] < bound.low - BOUND_TOL || weights[id] > bound.high + BOUND_TOL) {
      throw new StoreError(400, `weights_bounds: ${id} = ${weights[id]} outside [${bound.low}, ${bound.high}]`);
    }
  }
  return weights;
}

/** Policy profile: finite numeric fields and a known preserve mode. */
export function requirePolicyProfile(raw: unknown, today: string): RiskProfileInput {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new StoreError(400, "invalid_profile: must be an object");
  }
  const source = raw as Record<string, unknown>;
  for (const key of POLICY_PROFILE_NUMBERS) {
    const value = source[key];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new StoreError(400, `invalid_profile: ${key} must be a finite number`);
    }
  }
  if (!["real", "nominal", "target"].includes(String(source.preserveMode))) {
    throw new StoreError(400, "invalid_profile: preserveMode must be real, nominal or target");
  }
  const target = source.targetTerminalCapitalRub;
  if (target !== undefined && (typeof target !== "number" || !Number.isFinite(target))) {
    throw new StoreError(400, "invalid_profile: targetTerminalCapitalRub must be finite");
  }
  // TD-41: optional tax fields — presence is validated, absence keeps legacy policies.
  const iisRub = source.iisRub;
  if (iisRub !== undefined
    && (typeof iisRub !== "number" || !Number.isFinite(iisRub) || iisRub < 0)) {
    throw new StoreError(400, "invalid_profile: iisRub must be a non-negative number");
  }
  const iisOpenYear = source.iisOpenYear;
  if (iisOpenYear !== undefined
    && (typeof iisOpenYear !== "number" || !Number.isInteger(iisOpenYear)
      || iisOpenYear < 2024 || iisOpenYear > 2100)) {
    throw new StoreError(400, "invalid_profile: iisOpenYear must be an integer in [2024, 2100]");
  }
  const maxKeyRatePercent = source.maxKeyRatePercent;
  if (maxKeyRatePercent !== undefined
    && (typeof maxKeyRatePercent !== "number" || !Number.isFinite(maxKeyRatePercent)
      || maxKeyRatePercent < 0 || maxKeyRatePercent > 100)) {
    throw new StoreError(400, "invalid_profile: maxKeyRatePercent must be in [0, 100]");
  }
  return {
    capitalRub: source.capitalRub as number,
    externalCushionRub: source.externalCushionRub as number,
    horizonYears: source.horizonYears as number,
    annualNetWithdrawalRub: source.annualNetWithdrawalRub as number,
    preserveMode: source.preserveMode as PreserveMode,
    expectedInflation: source.expectedInflation as number,
    effectiveTaxRate: source.effectiveTaxRate as number,
    feeDrag: source.feeDrag as number,
    dTolerance: source.dTolerance as number,
    dBuffer: source.dBuffer as number,
    ...(target !== undefined ? { targetTerminalCapitalRub: target as number } : {}),
    asOfDate: typeof source.asOfDate === "string" ? source.asOfDate : today,
    maxDurationYears: source.maxDurationYears as number,
    maxFxShare: source.maxFxShare as number,
    maxSingleFactorCvarShare: source.maxSingleFactorCvarShare as number,
    maxEquityCvarShare: source.maxEquityCvarShare as number,
  };
}
