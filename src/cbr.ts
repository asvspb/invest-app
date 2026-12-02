/**
 * @fileoverview CBR data fetchers (key rate, daily rates). No DOM — used by Vue components.
 */

import type { CbrRateResponse, CbrRatesResponse } from "@shared/types";

/** Fetches the CBR key rate as a number; no DOM, so Vue components can reuse it. */
export async function fetchCbrRateValue(): Promise<number> {
  const resp = await fetch("/api/cbr-key-rate?refresh=true");
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = (await resp.json()) as CbrRateResponse;
  const rate = parseFloat(String(data.rate));
  if (isNaN(rate)) throw new Error("Invalid rate value");
  return rate;
}

/** Fetches CBR daily rates; no DOM, for Vue components. */
export async function fetchCbrRatesValue(): Promise<CbrRatesResponse> {
  const resp = await fetch("/api/cbr-rates");
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return (await resp.json()) as CbrRatesResponse;
}
