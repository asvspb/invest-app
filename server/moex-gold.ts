/**
 * @fileoverview MOEX ISS gold price proxy for the metals channel comparison.
 * GLDRUB_TOM is priced in ₽ per gram, same units as the CBR accounting price.
 */

import type { Express, Request, Response } from "express";
import { fetchWithTimeout } from "./http";
import { parseIssMarketData } from "./moex";

interface MoexGoldData {
  price: number;
  date: string;
  time: string;
}

// Board is mandatory in the path: without it ISS returns rows per board (first may not be CETS).
const GOLD_SECID = "GLDRUB_TOM";
const GOLD_BOARD = "CETS";
const GOLD_ISS_URL =
  `http://iss.moex.com/iss/engines/currency/markets/selt/boards/${GOLD_BOARD}/securities/${GOLD_SECID}.json`;
const GOLD_TTL_MS = 60_000;

let goldCache: { data: MoexGoldData | null; ts: number } = { data: null, ts: 0 };

async function loadGold(): Promise<MoexGoldData> {
  const resp = await fetchWithTimeout(
    `${GOLD_ISS_URL}?iss.meta=off&iss.only=marketdata,securities`,
  );
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const parsed = parseIssMarketData(await resp.json(), true);
  if (!parsed) throw new Error("No MARKETPRICE/LAST/PREVPRICE for GLDRUB_TOM");

  const data: MoexGoldData = {
    price: parsed.price,
    date: parsed.date
      || new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" }),
    time: parsed.time,
  };
  goldCache = { data, ts: Date.now() };
  return data;
}

export function registerMoexGoldRoute(app: Express): void {
  app.get("/api/moex-gold", async (req: Request, res: Response) => {
    const fresh = goldCache.data !== null && Date.now() - goldCache.ts < GOLD_TTL_MS;
    try {
      if (req.query.refresh === "true" || !fresh) {
        const data = await loadGold();
        res.json({ ...data, cached: false });
        return;
      }
      if (goldCache.data) {
        res.json({ ...goldCache.data, cached: true });
        return;
      }
      res.status(502).json({ error: "MOEX gold unavailable" });
    } catch (err) {
      console.error("MOEX gold proxy error:", (err as Error).message);
      if (goldCache.data) {
        res.json({ ...goldCache.data, cached: true, stale: true });
      } else {
        res.status(502).json({ error: "MOEX gold unavailable" });
      }
    }
  });
}
