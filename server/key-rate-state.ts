/**
 * @fileoverview Shared cached CBR key rate (server state).
 * Used by /api/cbr-key-rate and as the fallback for the key-rate event when
 * observations are empty or stale (spec-portfolio-iter3 §5).
 */

export const DEFAULT_KEY_RATE = 21;

let cachedKeyRate = DEFAULT_KEY_RATE;

export function getCachedKeyRate(): number {
  return cachedKeyRate;
}

export function setCachedKeyRate(rate: number): void {
  if (Number.isFinite(rate) && rate > 0) cachedKeyRate = rate;
}
