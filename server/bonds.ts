/**
 * @fileoverview MOEX ISS bond proxy: search + instrument details (coupons, quote).
 * HTTP-only ISS (HTTPS breaks on TLS from this network), TTL caches, stale fallback.
 */

import type { Express, Request, Response } from "express";
import { fetchWithTimeout, isRecord } from "./http";
import { getDb } from "./db";
import { BondHistoryUnavailableError, loadBondHistory } from "./bond-history";
import { mergeBondizationPages, parseBondDetails, parseBondSearch } from "../src/shared/bond-moex";
import { parseIssFloaterFormula } from "../src/shared/floater-benchmark";
import { isFloaterBondType, isModelableOfzFloater } from "../src/shared/floater-model";
import { parseBondBoard, type BondBoardCandidate } from "../src/shared/bond-board";

const ISS_ROOT = "http://iss.moex.com/iss";
const SEARCH_TTL_MS = 10 * 60_000;
const QUOTE_TTL_MS = 5 * 60_000;
const BONDIZATION_TTL_MS = 60 * 60_000;
const BONDIZATION_PAGE_SIZE = 100;
const BONDIZATION_MAX_PAGES = 10;
const BOARD_TTL_MS = 15 * 60_000;
const DESCRIPTION_TTL_MS = 24 * 60 * 60_000;
const MIN_QUERY_LENGTH = 2;
const MAX_QUERY_LENGTH = 100;
const SECID_PATTERN = /^[A-Z0-9_-]{3,20}$/i;
const BOARD_PATTERN = /^[A-Z0-9]{2,8}$/;
const DEFAULT_MIN_LIQUIDITY = 1_000_000;
const OFZ_MAX_LIST_LEVEL = 3;
const CORP_MAX_LIST_LEVEL = 2;

type BoardId = "TQOB" | "TQCB";

interface CacheEntry {
  data: unknown;
  ts: number;
}

const searchCache = new Map<string, CacheEntry>();
const quoteCache = new Map<string, CacheEntry>();
const bondizationCache = new Map<string, CacheEntry>();
const descriptionCache = new Map<string, CacheEntry>();
const boardCache = new Map<BoardId, { data: BondBoardCandidate[]; ts: number }>();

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

function sectionLength(raw: unknown, section: string): number {
  if (!isRecord(raw) || !isRecord(raw[section])) return 0;
  const data = raw[section].data;
  return Array.isArray(data) ? data.length : 0;
}

/** ISS bondization defaults to 20 rows; fetch pages of 100 until both sections end. */
async function fetchBondization(secid: string): Promise<unknown> {
  const pages: unknown[] = [];
  for (let page = 0; page < BONDIZATION_MAX_PAGES; page += 1) {
    const start = page * BONDIZATION_PAGE_SIZE;
    const url =
      `${ISS_ROOT}/securities/${encodeURIComponent(secid)}/bondization.json`
      + `?iss.meta=off&iss.only=coupons,amortizations`
      + `&limit=${BONDIZATION_PAGE_SIZE}&start=${start}`;
    const resp = await fetchWithTimeout(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const raw: unknown = await resp.json();
    pages.push(raw);
    if (
      sectionLength(raw, "coupons") < BONDIZATION_PAGE_SIZE
      && sectionLength(raw, "amortizations") < BONDIZATION_PAGE_SIZE
    ) {
      break;
    }
  }
  return mergeBondizationPages(pages);
}

async function loadBondization(
  secid: string,
  refresh: boolean,
): Promise<{ raw: unknown; stale: boolean }> {
  const cached = bondizationCache.get(secid);
  const fresh = cached !== undefined && Date.now() - cached.ts < BONDIZATION_TTL_MS;
  if (!refresh && fresh && cached !== undefined) {
    return { raw: cached.data, stale: false };
  }

  try {
    const raw = await fetchBondization(secid);
    bondizationCache.set(secid, { data: raw, ts: Date.now() });
    return { raw, stale: false };
  } catch (err) {
    if (cached !== undefined) return { raw: cached.data, stale: true };
    throw err;
  }
}

async function loadBoardCandidates(
  board: BoardId,
  today: string,
  refresh: boolean,
): Promise<{ items: BondBoardCandidate[]; stale: boolean }> {
  const cached = boardCache.get(board);
  const fresh = cached !== undefined && Date.now() - cached.ts < BOARD_TTL_MS;
  if (!refresh && fresh && cached !== undefined) {
    return { items: cached.data, stale: false };
  }

  const maxListLevel = board === "TQCB" ? CORP_MAX_LIST_LEVEL : OFZ_MAX_LIST_LEVEL;
  const url =
    `${ISS_ROOT}/engines/stock/markets/bonds/boards/${board}/securities.json`
    + "?iss.meta=off&iss.only=securities,marketdata";

  try {
    const resp = await fetchWithTimeout(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const raw: unknown = await resp.json();
    // Store only the compact filtered array; the 3.1 MB raw TQCB response is dropped here.
    const items = parseBondBoard(raw, board, today, 0, maxListLevel);
    boardCache.set(board, { data: items, ts: Date.now() });
    return { items, stale: false };
  } catch (err) {
    if (cached !== undefined) return { items: cached.data, stale: true };
    throw err;
  }
}

/** Формула флоатера из description ISS (суточный кеш); при сбое сети — null
 * (кроме старых ОФЗ-ПК 85–95 дн., там fallback RUONIA + 0 как в «Песочнице»). */
async function loadFloaterFormula(
  secid: string, refresh: boolean,
): Promise<ReturnType<typeof parseIssFloaterFormula>> {
  const encoded = encodeURIComponent(secid);
  try {
    const result = await loadIss(
      `${ISS_ROOT}/securities/${encoded}.json?iss.meta=off&iss.only=description`,
      descriptionCache, secid, DESCRIPTION_TTL_MS, refresh,
    );
    return parseIssFloaterFormula(result.raw);
  } catch (err) {
    console.warn(`Floater description failed (${secid}):`, (err as Error).message);
    return null;
  }
}

async function loadFloaterFormulaWithFallback(
  secid: string, bondType: string | null, periodDays: number | null, refresh: boolean,
): Promise<ReturnType<typeof parseIssFloaterFormula>> {
  const formula = await loadFloaterFormula(secid, refresh);
  if (formula !== null) return formula;
  return isModelableOfzFloater(secid, bondType, periodDays) ? { benchmark: "RUONIA", spreadPp: 0 } : null;
}

export function registerBondRoutes(app: Express): void {
  app.get("/api/bonds/board", async (req: Request, res: Response) => {
    const risk = String(req.query.risk ?? "ofz");
    if (risk !== "ofz" && risk !== "ofz_corp") {
      res.status(400).json({ error: "risk must be ofz or ofz_corp" });
      return;
    }

    const rawMin = Number(req.query.minLiquidity ?? DEFAULT_MIN_LIQUIDITY);
    const minLiquidity =
      Number.isFinite(rawMin) && rawMin >= 0 ? rawMin : DEFAULT_MIN_LIQUIDITY;
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
    const boards: BoardId[] = risk === "ofz" ? ["TQOB"] : ["TQOB", "TQCB"];

    try {
      const loaded = await Promise.all(
        boards.map((board) => loadBoardCandidates(board, today, req.query.refresh === "true")),
      );
      const items = loaded
        .flatMap((result) => result.items)
        .filter((candidate) => candidate.valToday >= minLiquidity);
      res.json({ items, stale: loaded.some((result) => result.stale) });
    } catch (err) {
      console.error("Bond board failed:", (err as Error).message);
      res.status(502).json({ error: "MOEX bond board unavailable" });
    }
  });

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

  // Literal /history path must stay before /:secid (Express matches by length order too).
  app.get("/api/bonds/:secid/history", async (req: Request, res: Response) => {
    const secid = String(req.params.secid ?? "").toUpperCase();
    if (!SECID_PATTERN.test(secid)) {
      res.status(400).json({ error: "invalid secid" });
      return;
    }
    const boardRaw = req.query.board;
    const board = typeof boardRaw === "string" && boardRaw.trim() !== "" ? boardRaw.trim().toUpperCase() : null;
    if (board !== null && !BOARD_PATTERN.test(board)) {
      res.status(400).json({ error: "invalid board" });
      return;
    }
    try {
      const response = await loadBondHistory(getDb(), secid, board, req.query.refresh === "true");
      res.json(response);
    } catch (err) {
      if (err instanceof BondHistoryUnavailableError) {
        console.error(`Bond history unavailable (${secid}):`, err.message);
        res.status(503).json({ error: "MOEX bond history unavailable", unavailable: true });
        return;
      }
      console.error(`Bond history failed (${secid}):`, (err as Error).message);
      res.status(503).json({ error: "MOEX bond history unavailable", unavailable: true });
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
    const refresh = req.query.refresh === "true";

    try {
      const [quote, bondization] = await Promise.all([
        loadIss(quoteUrl, quoteCache, secid, QUOTE_TTL_MS, refresh),
        loadBondization(secid, refresh),
      ]);
      const bond = parseBondDetails(quote.raw, bondization.raw);
      if (!bond) {
        res.status(404).json({ error: "bond not found" });
        return;
      }
      if (isFloaterBondType(bond.bondType)) {
        const formula = await loadFloaterFormulaWithFallback(
          secid, bond.bondType, bond.couponPeriodDays, refresh,
        );
        bond.floaterBenchmark = formula?.benchmark ?? null;
        bond.floaterSpreadPp = formula?.spreadPp ?? null;
      }
      res.json({ bond, stale: quote.stale || bondization.stale });
    } catch (err) {
      console.error(`Bond details failed (${secid}):`, (err as Error).message);
      res.status(502).json({ error: "MOEX bond data unavailable" });
    }
  });
}
