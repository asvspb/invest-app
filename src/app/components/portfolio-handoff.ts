/**
 * @fileoverview «В портфель»: posts a lot to the portfolio ledger (TD-21 handoff).
 * Single place for the bonds/ladder tabs to share validation and error handling.
 */

const API_TIMEOUT_MS = 8_000;

export interface LotPayload {
  accountType: string;
  assetClass: string;
  secid: string;
  title: string;
  quantity: number;
  avgBuyPrice: number;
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const response = await fetch("/api/portfolio/lots", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { error?: string } | null;
      return { ok: false, error: body?.error ?? `HTTP ${response.status}` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: (error as Error).name === "AbortError"
      ? "Таймаут запроса"
      : (error as Error).message };
  } finally {
    clearTimeout(timer);
  }
}
