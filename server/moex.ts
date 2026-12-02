/**
 * @fileoverview MOEX ISS exchange-rate proxy for the bank-vs-exchange comparison
 * (docs/ai/spec-fx-bank-vs-exchange.md).
 *
 * HTTP only: HTTPS to iss.moex.com breaks on TLS from this network (spec Блокер №1).
 */

import type { Express, Request, Response } from "express";
import { fetchWithTimeout, isRecord } from "./http";

interface MoexRateData {
  code: string;
  price: number;
  date: string;
  time: string;
}

const MOEX_RATE_TTL_MS = 60_000;
const MOEX_ISS_URL =
  "http://iss.moex.com/iss/engines/currency/markets/selt/boards/CETS/securities";
const MOEX_RATE_SECIDS: Record<string, string> = {
  USD: "USD000UTSTOM",
  EUR: "EUR_RUB__TOM",
  CNY: "CNYRUB_TOM",
};
const moexRateCache: Record<string, { data: MoexRateData | null; ts: number }> = {};

/**
 * MOEX ISS marketdata → { price, time }. By default LAST wins and falls back to
 * MARKETPRICE (verified: EUR LAST=null, MARKETPRICE=90.4654); UPDATETIME then belongs
 * to the last trade, not the quote — report no time.
 * `preferMarketPrice` reverses the order for illiquid instruments (gold): LAST can be
 * a stale trade, MARKETPRICE is ISS's current estimate.
 */
export function parseIssMarketData(
  raw: unknown,
  preferMarketPrice = false,
): { price: number; time: string } | null {
  if (!isRecord(raw) || !isRecord(raw.marketdata)) return null;
  const { columns, data } = raw.marketdata;
  if (!Array.isArray(columns) || !Array.isArray(data)) return null;
  const row = data[0];
  if (!Array.isArray(row)) return null;

  const cell = (name: string): unknown => {
    const idx = columns.indexOf(name);
    return idx >= 0 && idx < row.length ? row[idx] : null;
  };
  const toNumber = (value: unknown): number | null => {
    const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
    return Number.isFinite(n) ? n : null;
  };

  const last = toNumber(cell("LAST"));
  const market = toNumber(cell("MARKETPRICE"));
  const price = preferMarketPrice ? market ?? last : last ?? market;
  if (price === null) return null;
  const time = preferMarketPrice || last !== null ? cell("UPDATETIME") : "";
  return { price, time: typeof time === "string" ? time : "" };
}

async function loadMoexRate(code: string, secid: string): Promise<MoexRateData> {
  const url = `${MOEX_ISS_URL}/${secid}.json?iss.meta=off&iss.only=marketdata`;
  const issRes = await fetchWithTimeout(url);
  if (!issRes.ok) throw new Error(`HTTP ${issRes.status}`);
  const parsed = parseIssMarketData(await issRes.json());
  if (!parsed) throw new Error("No LAST/MARKETPRICE in ISS response");

  const data: MoexRateData = {
    code,
    price: parsed.price,
    // Moscow date: toISOString() would report the previous day before 03:00 MSK.
    date: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" }),
    time: parsed.time,
  };
  moexRateCache[code] = { data, ts: Date.now() };
  return data;
}

export function registerMoexRoutes(app: Express): void {
  app.get("/api/moex-rate", async (req: Request, res: Response) => {
    const code = String(req.query.code ?? "").toUpperCase();
    const secid = MOEX_RATE_SECIDS[code];
    if (!secid) {
      // GBP/TRY/KZT have no exchange pair — expected 400, not a failure.
      res.status(400).json({ error: "unsupported code" });
      return;
    }

    const cached = moexRateCache[code];
    const fresh =
      cached !== undefined && cached.data !== null && Date.now() - cached.ts < MOEX_RATE_TTL_MS;
    try {
      if (req.query.refresh === "true" || !fresh) {
        const data = await loadMoexRate(code, secid);
        res.json({ ...data, cached: false });
        return;
      }

      if (cached?.data) {
        res.json({ ...cached.data, cached: true });
      } else {
        res.status(502).json({ error: "MOEX rate unavailable" });
      }
    } catch (err) {
      console.error("MOEX rate proxy error:", (err as Error).message);
      const stale = moexRateCache[code]?.data;
      if (stale) {
        res.json({ ...stale, cached: true, stale: true });
      } else {
        res.status(502).json({ error: "MOEX rate unavailable" });
      }
    }
  });
}
