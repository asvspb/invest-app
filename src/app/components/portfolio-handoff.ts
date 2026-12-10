/**
 * @fileoverview «В портфель»: posts a lot to the portfolio ledger (TD-21 handoff).
 * Single place for the bonds/ladder tabs to share validation and error handling.
 */

import { apiRequestJson } from "../api-client";

const API_TIMEOUT_MS = 8_000;

export interface LotPayload {
  accountType: string;
  assetClass: string;
  secid: string;
  title: string;
  quantity: number;
  avgBuyPrice: number;
  faceValue?: number | null;
  buyDate: string;
  maturityDate?: string | null;
  offerDate?: string | null;
  issuer?: string | null;
}

export interface LotResponse {
  ok: boolean;
  error?: string;
}

/** OFZ series (SU26xxx) map to the OFZ ladder class, everything else to corporates. */
export function assetClassForSecid(secid: string): string {
  return secid.startsWith("SU26") ? "ofz_pd_ladder" : "corporate_bonds";
}

export async function postLot(payload: LotPayload): Promise<LotResponse> {
  try {
    await apiRequestJson("/api/portfolio/lots", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      timeoutMs: API_TIMEOUT_MS,
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: (error as Error).name === "AbortError"
      ? "Таймаут запроса"
      : (error as Error).message };
  }
}
