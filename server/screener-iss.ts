/**
 * @fileoverview Cached MOEX ISS board loaders for the instrument screener (Stage 1).
 * Uses HTTP ISS (TLS issue in this network), TTL cache (15m), in-flight dedup, stale fallback.
 */

import { fetchWithTimeout } from "./http";
import { fetchCbrGoldRate, fetchFxRates } from "./portfolio-prices";
import {
  mergeBondBoardsBySecid,
  parseBondsFromIss,
  parseFundsFromIss,
  parseGoldSpotFromIss,
} from "./screener-parse";
import type { RawBondCandidate, RawFundCandidate, RawGoldSpot } from "../src/shared/screener-types";

const ISS_ROOT = "http://iss.moex.com/iss";
const ISS_TIMEOUT_MS = 20_000;
const SCREENER_TTL_MS = 15 * 60_000;

interface BoardCache<T> {
  data: T;
  ts: number;
  inFlight?: Promise<T>;
}

const cache = new Map<string, BoardCache<unknown>>();

export interface LoadedBoard<T> {
  data: T;
  stale: boolean;
}

function trimCache(currentKey: string, maxEntries: number): void {
  if (maxEntries <= 0 || cache.size <= maxEntries) return;
  for (const key of [...cache.keys()]) {
    if (cache.size <= maxEntries) break;
    if (key === currentKey) continue;
    if (cache.get(key)?.inFlight) continue;
    cache.delete(key);
  }
}

export async function loadCached<T>(
  key: string,
  loader: () => Promise<T>,
  refresh: boolean,
  ttlMs = SCREENER_TTL_MS,
  maxEntries = 0,
): Promise<LoadedBoard<T>> {
  const entry = cache.get(key) as BoardCache<T> | undefined;
  const fresh = entry !== undefined && Date.now() - entry.ts < ttlMs;
  if (!refresh && fresh && entry !== undefined) {
    // Освежаем позицию ключа (LRU-порядок Map) для будущего вытеснения.
    cache.delete(key);
    cache.set(key, entry);
    return { data: entry.data, stale: false };
  }
  if (entry?.inFlight) {
    try {
      const data = await entry.inFlight;
      return { data, stale: false };
    } catch (err) {
      if (entry.data !== undefined) return { data: entry.data, stale: true };
      throw err;
    }
  }

  const promise = loader();
  cache.set(key, { data: entry?.data as T, ts: entry?.ts ?? 0, inFlight: promise });
  trimCache(key, maxEntries);
  try {
    const data = await promise;
    cache.delete(key);
    cache.set(key, { data, ts: Date.now() });
    trimCache(key, maxEntries);
    return { data, stale: false };
  } catch (err) {
    if (entry !== undefined && entry.data !== undefined) {
      cache.delete(key);
      cache.set(key, { data: entry.data, ts: entry.ts });
      trimCache(key, maxEntries);
      return { data: entry.data, stale: true };
    }
    cache.delete(key);
    throw err;
  }
}

async function fetchIssJson(path: string): Promise<unknown> {
  const resp = await fetchWithTimeout(`${ISS_ROOT}${path}`, { timeoutMs: ISS_TIMEOUT_MS });
  if (!resp.ok) throw new Error(`MOEX ISS HTTP ${resp.status}`);
  return resp.json();
}

export async function loadOfzBoard(refresh: boolean): Promise<LoadedBoard<RawBondCandidate[]>> {
  return loadCached("board:TQOB", async () => {
    const raw = await fetchIssJson("/engines/stock/markets/bonds/boards/TQOB/securities.json?iss.meta=off&iss.only=securities,marketdata");
    return parseBondsFromIss(raw, "TQOB");
  }, refresh);
}

export async function loadTqcbBoard(refresh: boolean): Promise<LoadedBoard<RawBondCandidate[]>> {
  return loadCached("board:TQCB", async () => {
    const raw = await fetchIssJson("/engines/stock/markets/bonds/boards/TQCB/securities.json?iss.meta=off&iss.only=securities,marketdata");
    return parseBondsFromIss(raw, "TQCB");
  }, refresh);
}

export async function loadReplacementBoard(
  refresh: boolean,
): Promise<LoadedBoard<{ rows: RawBondCandidate[]; fxRates: Record<string, number> }>> {
  const [tqcbRes, repExtra] = await Promise.all([
    loadTqcbBoard(refresh),
    loadCached("board:TQOY_FX", async () => {
      const [tqoyRaw, fxRates] = await Promise.all([
        fetchIssJson("/engines/stock/markets/bonds/boards/TQOY/securities.json?iss.meta=off&iss.only=securities,marketdata").catch(() => null),
        fetchFxRates(),
      ]);
      const tqoyRows = tqoyRaw ? parseBondsFromIss(tqoyRaw, "TQOY", fxRates) : [];
      return { tqoyRows, fxRates };
    }, refresh),
  ]);
  return {
    data: {
      rows: mergeBondBoardsBySecid(tqcbRes.data, repExtra.data.tqoyRows),
      fxRates: repExtra.data.fxRates,
    },
    stale: tqcbRes.stale || repExtra.stale,
  };
}

export async function loadFundsBoard(refresh: boolean): Promise<LoadedBoard<RawFundCandidate[]>> {
  return loadCached("board:FUNDS", async () => {
    // 2026: БПИФ переехали с TQTF на TQBR (SECTYPE = "J"). Сначала TQBR,
    // фолбэк на TQTF — только если на TQBR фондов нет (легаси-доска).
    const tqbrRaw = await fetchIssJson("/engines/stock/markets/shares/boards/TQBR/securities.json?iss.meta=off&iss.only=securities,marketdata");
    const tqbrFunds = parseFundsFromIss(tqbrRaw, "J");
    if (tqbrFunds.length > 0) return tqbrFunds;
    const tqtfRaw = await fetchIssJson("/engines/stock/markets/shares/boards/TQTF/securities.json?iss.meta=off&iss.only=securities,marketdata");
    return parseFundsFromIss(tqtfRaw);
  }, refresh);
}

export async function loadGoldBoard(
  refresh: boolean,
): Promise<LoadedBoard<{ spot: RawGoldSpot | null; funds: RawFundCandidate[]; goldBonds: RawBondCandidate[]; cbrGoldRubPerGram: number | null }>> {
  const [fundsRes, tqcbRes, goldOnlyRes] = await Promise.all([
    loadFundsBoard(refresh),
    loadTqcbBoard(refresh),
    loadCached("board:GOLD_SPOT_CBR", async () => {
      const [spotRaw, cbrGold] = await Promise.all([
        fetchIssJson("/engines/currency/markets/selt/boards/CETS/securities/GLDRUB_TOM.json?iss.meta=off&iss.only=securities,marketdata").catch(() => null),
        fetchCbrGoldRate().catch(() => null),
      ]);
      return {
        spot: spotRaw ? parseGoldSpotFromIss(spotRaw, cbrGold?.price ?? null) : null,
        cbrGoldRubPerGram: cbrGold?.price ?? null,
      };
    }, refresh),
  ]);
  const goldBonds = tqcbRes.data.filter((b) => /(?:^|[\s_-])(?:GOLD01|GOLD02|СЕЛИГД)/i.test(`${b.secid} ${b.shortName}`));
  return {
    data: {
      spot: goldOnlyRes.data.spot,
      funds: fundsRes.data,
      goldBonds,
      cbrGoldRubPerGram: goldOnlyRes.data.cbrGoldRubPerGram,
    },
    stale: fundsRes.stale || tqcbRes.stale || goldOnlyRes.stale,
  };
}
