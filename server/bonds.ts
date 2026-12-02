/**
 * @fileoverview MOEX ISS bond proxy: search + instrument details (coupons, quote).
 * HTTP-only ISS (HTTPS breaks on TLS from this network), TTL caches, stale fallback.
 */

import type { Express, Request, Response } from "express";
import { fetchWithTimeout } from "./http";
import { parseBondDetails, parseBondSearch } from "../src/shared/bond-moex";

const ISS_ROOT = "http://iss.moex.com/iss";
const SEARCH_TTL_MS = 10 * 60_000;
const QUOTE_TTL_MS = 5 * 60_000;
const BONDIZATION_TTL_MS = 60 * 60_000;
const MIN_QUERY_LENGTH = 2;
const MAX_QUERY_LENGTH = 100;
const SECID_PATTERN = /^[A-Z0-9_-]{3,20}$/i;

interface CacheEntry {
  data: unknown;
  ts: number;
}

const searchCache = new Map<string, CacheEntry>();
const quoteCache = new Map<string, CacheEntry>();
const bondizationCache = new Map<string, CacheEntry>();

async function loadIss(
  url: string,
  cache: Map<string, CacheEntry>,
  key: string,
  ttlMs: number,
  refresh: boolean,
): Promise<{ raw: unknown; stale: boolean }> {
  const cached = cache.get(key);
  const fresh = cached !== undefined && Date.now() - cached.ts < ttlMs;
  if (!refresh && fresh && cached !== undefined) {
    return { raw: cached.data, stale: false };
  }

  try {
    const resp = await fetchWithTimeout(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const raw: unknown = await resp.json();
    cache.set(key, { data: raw, ts: Date.now() });
    return { raw, stale: false };
  } catch (err) {
    if (cached !== undefined) return { raw: cached.data, stale: true };
    throw err;
  }
}

export function registerBondRoutes(app: Express): void {
  // Register the literal path before /:secid, otherwise Express treats "search" as a secid.
  app.get("/api/bonds/search", async (req: Request, res: Response) => {
    const query = String(req.query.q ?? "").trim();
    if (query.length < MIN_QUERY_LENGTH || query.length > MAX_QUERY_LENGTH) {
      res.status(400).json({ error: "q must be 2..100 characters" });
      return;
    }

    const url =
      `${ISS_ROOT}/securities.json?q=${encodeURIComponent(query)}`
      + "&iss.meta=off&is_trading=1";

    try {
      const result = await loadIss(
        url,
        searchCache,
        `search:${query.toLowerCase()}`,
        SEARCH_TTL_MS,
        req.query.refresh === "true",
      );
      res.json({ items: parseBondSearch(result.raw), stale: result.stale });
    } catch (err) {
      console.error("Bond search failed:", (err as Error).message);
      res.status(502).json({ error: "MOEX search unavailable" });
    }
  });

  app.get("/api/bonds/:secid", async (req: Request, res: Response) => {
    const secid = String(req.params.secid ?? "").toUpperCase();
    if (!SECID_PATTERN.test(secid)) {
      res.status(400).json({ error: "invalid secid" });
      return;
    }

    const encoded = encodeURIComponent(secid);
    const quoteUrl =
      `${ISS_ROOT}/engines/stock/markets/bonds/securities/${encoded}.json`
      + "?iss.meta=off&iss.only=securities,marketdata";
    const bondizationUrl =
      `${ISS_ROOT}/securities/${encoded}/bondization.json`
      + "?iss.meta=off&iss.only=coupons,amortizations";
    const refresh = req.query.refresh === "true";

    try {
      const [quote, bondization] = await Promise.all([
        loadIss(quoteUrl, quoteCache, secid, QUOTE_TTL_MS, refresh),
        loadIss(bondizationUrl, bondizationCache, secid, BONDIZATION_TTL_MS, refresh),
      ]);
      const bond = parseBondDetails(quote.raw, bondization.raw);
      if (!bond) {
        res.status(404).json({ error: "bond not found" });
        return;
      }
      res.json({ bond, stale: quote.stale || bondization.stale });
    } catch (err) {
      console.error(`Bond details failed (${secid}):`, (err as Error).message);
      res.status(502).json({ error: "MOEX bond data unavailable" });
    }
  });
}
