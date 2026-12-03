/**
 * @fileoverview Field validation for the portfolio ledger (spec-portfolio-iter2 §6).
 * Keeps portfolio-store.ts below the 300-line limit.
 */

import { ASSET_ORDER } from "../src/shared/advisor-portfolio";
import type { AssetClassId } from "../src/shared/advisor-types";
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
