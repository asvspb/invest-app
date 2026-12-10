/**
 * @fileoverview MOEX ISS board loader for the instrument screener (Stage 1).
 * Uses HTTP ISS (TLS issue in this network), TTL cache (15m), in-flight dedup, stale fallback.
 */

import { fetchWithTimeout, isRecord } from "./http";
import { fetchCbrGoldRate, fetchFxRates } from "./portfolio-prices";
import type { RawBondCandidate, RawFundCandidate, RawGoldSpot } from "../src/shared/screener-types";

const ISS_ROOT = "http://iss.moex.com/iss";
const SCREENER_TTL_MS = 15 * 60_000;
const DAYS_PER_YEAR = 365;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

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

export async function loadCached<T>(
  key: string,
  loader: () => Promise<T>,
  refresh: boolean,
): Promise<LoadedBoard<T>> {
  const entry = cache.get(key) as BoardCache<T> | undefined;
  const fresh = entry !== undefined && Date.now() - entry.ts < SCREENER_TTL_MS;
  if (!refresh && fresh && entry !== undefined) {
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
  try {
    const data = await promise;
    cache.set(key, { data, ts: Date.now() });
    return { data, stale: false };
  } catch (err) {
    if (entry !== undefined && entry.data !== undefined) {
      cache.set(key, { data: entry.data, ts: entry.ts });
      return { data: entry.data, stale: true };
    }
    cache.delete(key);
    throw err;
  }
}

interface IssTable { columns: string[]; rows: unknown[][] }

function readTable(raw: unknown, section: string): IssTable | null {
  if (!isRecord(raw) || !isRecord(raw[section])) return null;
  const tbl = raw[section];
  if (!Array.isArray(tbl.columns) || !Array.isArray(tbl.data)) return null;
  return {
    columns: tbl.columns.filter((c): c is string => typeof c === "string"),
    rows: tbl.data.filter((r): r is unknown[] => Array.isArray(r)),
  };
}

function cell(row: unknown[], cols: string[], name: string): unknown {
  const idx = cols.indexOf(name);
  return idx >= 0 && idx < row.length ? row[idx] : null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

const txt = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;

const iso = (v: unknown): string | null => {
  const s = txt(v);
  return s !== null && ISO_DATE.test(s) && !s.startsWith("0000") ? s : null;
};

async function fetchIssJson(path: string): Promise<unknown> {
  const resp = await fetchWithTimeout(`${ISS_ROOT}${path}`);
  if (!resp.ok) throw new Error(`MOEX ISS HTTP ${resp.status}`);
  return resp.json();
}

function parseBondsFromIss(raw: unknown, boardId: string): RawBondCandidate[] {
  const secTbl = readTable(raw, "securities");
  const mdTbl = readTable(raw, "marketdata");
  if (!secTbl || !mdTbl) return [];
  const mdBySecid = new Map<string, unknown[]>();
  for (const r of mdTbl.rows) {
    const id = txt(cell(r, mdTbl.columns, "SECID"));
    if (id) mdBySecid.set(id, r);
  }

  const out: RawBondCandidate[] = [];
  for (const sec of secTbl.rows) {
    const secid = txt(cell(sec, secTbl.columns, "SECID"));
    if (!secid) continue;
    const md = mdBySecid.get(secid) ?? [];
    const pricePercent = num(cell(md, mdTbl.columns, "LAST"))
      ?? num(cell(md, mdTbl.columns, "MARKETPRICE"))
      ?? num(cell(sec, secTbl.columns, "PREVPRICE"))
      ?? num(cell(sec, secTbl.columns, "PREVWAPRICE"))
      ?? 0;
    const yieldPercent = num(cell(md, mdTbl.columns, "YIELD"))
      ?? num(cell(md, mdTbl.columns, "YIELDATPREVWAPRICE"))
      ?? num(cell(sec, secTbl.columns, "YIELDATPREVWAPRICE"))
      ?? 0;
    const durDays = num(cell(md, mdTbl.columns, "DURATION"))
      ?? num(cell(sec, secTbl.columns, "DURATION"));
    const offerDate = ["OFFERDATE", "PUTOPTIONDATE", "CALLOPTIONDATE"]
      .map((k) => iso(cell(sec, secTbl.columns, k)))
      .filter((d): d is string => d !== null)
      .sort()[0] ?? null;

    out.push({
      secid,
      isin: txt(cell(sec, secTbl.columns, "ISIN")),
      shortName: txt(cell(sec, secTbl.columns, "SHORTNAME")) ?? secid,
      boardId,
      bondType: txt(cell(sec, secTbl.columns, "BONDTYPE")),
      faceUnit: txt(cell(sec, secTbl.columns, "FACEUNIT")) ?? "SUR",
      faceValue: num(cell(sec, secTbl.columns, "FACEVALUE")) ?? 1000,
      pricePercent,
      lotSize: num(cell(sec, secTbl.columns, "LOTSIZE")) ?? 1,
      listLevel: num(cell(sec, secTbl.columns, "LISTLEVEL")) ?? 3,
      matDate: iso(cell(sec, secTbl.columns, "MATDATE")),
      offerDate,
      yieldPercent,
      durationYears: durDays !== null && durDays > 0 ? Number((durDays / DAYS_PER_YEAR).toFixed(2)) : null,
      dailyVolumeRub: num(cell(md, mdTbl.columns, "VALTODAY_RUR"))
        ?? num(cell(md, mdTbl.columns, "VALTODAY"))
        ?? 0,
      bid: num(cell(md, mdTbl.columns, "BID")),
      ask: num(cell(md, mdTbl.columns, "OFFER")),
    });
  }
  return out;
}

function parseFundsFromIss(raw: unknown): RawFundCandidate[] {
  const secTbl = readTable(raw, "securities");
  const mdTbl = readTable(raw, "marketdata");
  if (!secTbl || !mdTbl) return [];
  const mdBySecid = new Map<string, unknown[]>();
  for (const r of mdTbl.rows) {
    const id = txt(cell(r, mdTbl.columns, "SECID"));
    if (id) mdBySecid.set(id, r);
  }
  const out: RawFundCandidate[] = [];
  for (const sec of secTbl.rows) {
    const secid = txt(cell(sec, secTbl.columns, "SECID"));
    if (!secid) continue;
    const md = mdBySecid.get(secid) ?? [];
    const priceRub = num(cell(md, mdTbl.columns, "LAST"))
      ?? num(cell(md, mdTbl.columns, "MARKETPRICE"))
      ?? num(cell(sec, secTbl.columns, "PREVPRICE"))
      ?? 0;
    out.push({
      secid,
      isin: txt(cell(sec, secTbl.columns, "ISIN")),
      shortName: txt(cell(sec, secTbl.columns, "SHORTNAME")) ?? secid,
      priceRub,
      lotSize: num(cell(sec, secTbl.columns, "LOTSIZE")) ?? 1,
      dailyVolumeRub: num(cell(md, mdTbl.columns, "VALTODAY_RUR"))
        ?? num(cell(md, mdTbl.columns, "VALTODAY"))
        ?? 0,
      bid: num(cell(md, mdTbl.columns, "BID")),
      ask: num(cell(md, mdTbl.columns, "OFFER")),
    });
  }
  return out;
}

export async function loadOfzBoard(refresh: boolean): Promise<LoadedBoard<RawBondCandidate[]>> {
  return loadCached("board:TQOB", async () => {
    const raw = await fetchIssJson("/engines/stock/markets/bonds/boards/TQOB/securities.json?iss.meta=off&iss.only=securities,marketdata");
    return parseBondsFromIss(raw, "TQOB");
  }, refresh);
}

export async function loadReplacementBoard(refresh: boolean): Promise<LoadedBoard<{ rows: RawBondCandidate[]; fxRates: Record<string, number> }>> {
  return loadCached("board:REPLACEMENT", async () => {
    const [tqcbRaw, tqoyRaw, fxRates] = await Promise.all([
      fetchIssJson("/engines/stock/markets/bonds/boards/TQCB/securities.json?iss.meta=off&iss.only=securities,marketdata"),
      fetchIssJson("/engines/stock/markets/bonds/boards/TQOY/securities.json?iss.meta=off&iss.only=securities,marketdata").catch(() => null),
      fetchFxRates(),
    ]);
    const rows = [
      ...parseBondsFromIss(tqcbRaw, "TQCB"),
      ...(tqoyRaw ? parseBondsFromIss(tqoyRaw, "TQOY") : []),
    ];
    return { rows, fxRates };
  }, refresh);
}

export async function loadFundsBoard(refresh: boolean): Promise<LoadedBoard<RawFundCandidate[]>> {
  return loadCached("board:TQTF", async () => {
    const raw = await fetchIssJson("/engines/stock/markets/shares/boards/TQTF/securities.json?iss.meta=off&iss.only=securities,marketdata");
    return parseFundsFromIss(raw);
  }, refresh);
}

export async function loadGoldBoard(refresh: boolean): Promise<LoadedBoard<{ spot: RawGoldSpot | null; funds: RawFundCandidate[]; goldBonds: RawBondCandidate[]; cbrGoldRubPerGram: number | null }>> {
  return loadCached("board:GOLD", async () => {
    const [spotRaw, fundsRes, tqcbRaw, cbrGold] = await Promise.all([
      fetchIssJson("/engines/currency/markets/selt/boards/CETS/securities/GLDRUB_TOM.json?iss.meta=off&iss.only=securities,marketdata").catch(() => null),
      loadFundsBoard(refresh),
      fetchIssJson("/engines/stock/markets/bonds/boards/TQCB/securities.json?iss.meta=off&iss.only=securities,marketdata").catch(() => null),
      fetchCbrGoldRate().catch(() => null),
    ]);

    let spot: RawGoldSpot | null = null;
    if (spotRaw) {
      const secTbl = readTable(spotRaw, "securities");
      const mdTbl = readTable(spotRaw, "marketdata");
      const sec = secTbl?.rows[0] ?? [];
      const md = mdTbl?.rows[0] ?? [];
      const priceRubPerGram = (mdTbl && num(cell(md, mdTbl.columns, "LAST")))
        ?? (mdTbl && num(cell(md, mdTbl.columns, "MARKETPRICE")))
        ?? (secTbl && num(cell(sec, secTbl.columns, "PREVPRICE")))
        ?? cbrGold?.price
        ?? 0;
      spot = {
        secid: "GLDRUB_TOM",
        shortName: "Биржевое золото (спот CETS)",
        priceRubPerGram,
        lotSize: (secTbl && num(cell(sec, secTbl.columns, "LOTSIZE"))) ?? 1,
        dailyVolumeRub: (mdTbl && (num(cell(md, mdTbl.columns, "VALTODAY_RUR")) ?? num(cell(md, mdTbl.columns, "VALTODAY")))) ?? 0,
        bid: mdTbl ? num(cell(md, mdTbl.columns, "BID")) : null,
        ask: mdTbl ? num(cell(md, mdTbl.columns, "OFFER")) : null,
      };
    }

    const goldBonds = tqcbRaw
      ? parseBondsFromIss(tqcbRaw, "TQCB").filter((b) => /GOLD01|GOLD02|СЕЛИГД/i.test(`${b.secid} ${b.shortName}`))
      : [];
    return { spot, funds: fundsRes.data, goldBonds, cbrGoldRubPerGram: cbrGold?.price ?? null };
  }, refresh);
}
