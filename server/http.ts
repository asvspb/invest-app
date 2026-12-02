/**
 * @fileoverview Small HTTP helpers shared by the proxy endpoints.
 */

const FETCH_TIMEOUT_MS = 5_000;
const FETCH_UA = "Mozilla/5.0";

/** Fetch with AbortController timeout (AGENTS.md §8.1 — no hanging fetch). */
export async function fetchWithTimeout(url: string): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": FETCH_UA },
    });
  } finally {
    clearTimeout(timer);
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
