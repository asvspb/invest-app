/**
 * @fileoverview MOEX ISS loader for BPIF monitoring: live iNAV map, EOD anchor
 * slices (TQBR with TQTF fallback), benchmark summaries and row enrichment.
 */

import { fetchWithTimeout } from "./http";
import { fetchFxRates } from "./portfolio-prices";
import { loadCached, type LoadedBoard } from "./screener-iss";
import { readIssTable } from "./screener-parse";
import { loadBenchmarkSummaries } from "./screener-bpif-bench";
import { isoMinusDays, parseBoardHistoryMap, parseInavFromIss, readCursorTotal } from "./screener-bpif-parse";
import {
  DAYS_1M,
  DAYS_3M,
  DAYS_1Y,
  classifyBpifCategory,
  computeAnnualizedReturn,
  computeBpifReturn,
  computePremiumPct,
  computeSpreadPct,
  computeTrackingDiffPp,
  detectBpifAnomalies,
  matchBpifInav,
  type BpifBenchmarkId,
  type BpifBenchmarkSummary,
  type BpifRowMetrics,
  type InavQuote,
} from "../src/shared/screener-bpif";
import type { RawFundCandidate, ScreenerItem } from "../src/shared/screener-types";

export {
  isoMinusDays,
  parseBoardHistoryMap,
  parseInavFromIss,
  parseIssHistoryPoints,
  summarizeBenchmark,
} from "./screener-bpif-parse";
export { loadBenchmarkSummaries } from "./screener-bpif-bench";

const ISS_ROOT = "http://iss.moex.com/iss";
const ISS_INDEX_URL = `${ISS_ROOT}/engines/stock/markets/index/securities.json`
  + "?iss.meta=off&securities.columns=SECID,SHORTNAME,CURRENCYID"
  + "&marketdata.columns=SECID,CURRENTVALUE,LASTVALUE,TRADEDATE";
const ISS_SHARES_HIST = `${ISS_ROOT}/history/engines/stock/markets/shares/boards`;

const BPIF_MONITOR_TTL_MS = 60 * 60 * 1000;
const BPIF_INAV_TTL_MS = 5 * 60 * 1000;
const ANCHOR_MAX_SHIFT_DAYS = 7;
const TQTF_FALLBACK_MIN_MATCH_RATIO = 0.5;
const HISTORY_PAGE_LIMIT = 100;
const MAX_BOARD_PAGES = 6;


export interface AnchorSlice {
  date: string | null;
  prices: Map<string, number>;
}

interface BoardSlice {
  rowCount: number;
  prices: Map<string, number>;
}

export interface BpifEnrichment {
  rows: ScreenerItem[];
  bpifBenchmarks: BpifBenchmarkSummary[];
}

function mskToday(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

async function fetchJson(url: string): Promise<unknown> {
  const resp = await fetchWithTimeout(url);
  if (!resp.ok) throw new Error(`MOEX ISS HTTP ${resp.status}`);
  return resp.json();
}

function inavKeyOk(raw: unknown): boolean {
  return readIssTable(raw, "securities") !== null && readIssTable(raw, "marketdata") !== null;
}

async function fetchBoardSlice(board: string, date: string, allowed: ReadonlySet<string>): Promise<BoardSlice> {
  const prices = new Map<string, number>();
  let rowCount = 0;
  for (let page = 0; page < MAX_BOARD_PAGES; page++) {
    const start = page * HISTORY_PAGE_LIMIT;
    const url = `${ISS_SHARES_HIST}/${board}/securities.json?date=${date}&iss.meta=off`
      + `&limit=${HISTORY_PAGE_LIMIT}&start=${start}`
      + "&history.columns=SECID,CLOSE,LEGALCLOSEPRICE,WAPRICE";
    const raw = await fetchJson(url);
    const tbl = readIssTable(raw, "history");
    const pageRows = tbl?.rows.length ?? 0;
    rowCount += pageRows;
    for (const [secid, price] of parseBoardHistoryMap(raw, allowed)) prices.set(secid, price);
    const total = readCursorTotal(raw);
    const done = total > 0 ? start + HISTORY_PAGE_LIMIT >= total : pageRows < HISTORY_PAGE_LIMIT;
    if (done) break;
  }
  return { rowCount, prices };
}

export async function fetchLiveInavMap(refresh = false): Promise<LoadedBoard<Map<string, InavQuote>>> {
  return loadCached("bpif:inav", async () => {
    const raw = await fetchJson(ISS_INDEX_URL);
    if (!inavKeyOk(raw)) throw new Error("markets/index: unexpected payload");
    return parseInavFromIss(raw);
  }, refresh, BPIF_INAV_TTL_MS);
}

/** Якорный срез доски: TQBR; при покрытии < 50 % фондов — догрузка TQTF на ту же дату. */
export async function fetchAnchorBoardPrices(
  targetDateIso: string,
  expectedIds: string[],
  refresh = false,
): Promise<LoadedBoard<AnchorSlice>> {
  return loadCached(`bpif:anchor:${targetDateIso}`, async () => {
    const allowed = new Set(expectedIds.map((id) => id.toUpperCase()));
    for (let shift = 0; shift <= ANCHOR_MAX_SHIFT_DAYS; shift++) {
      const date = isoMinusDays(targetDateIso, shift);
      const slice = await fetchBoardSlice("TQBR", date, allowed);
      if (slice.rowCount === 0) continue;
      if (expectedIds.length > 0 && slice.prices.size / expectedIds.length < TQTF_FALLBACK_MIN_MATCH_RATIO) {
        const tqtf = await fetchBoardSlice("TQTF", date, allowed);
        for (const [secid, price] of tqtf.prices) if (!slice.prices.has(secid)) slice.prices.set(secid, price);
      }
      return { date, prices: slice.prices };
    }
    return { date: null, prices: new Map<string, number>() };
  }, refresh, BPIF_MONITOR_TTL_MS);
}

async function settle<T>(promise: Promise<T>, fallback: T, label: string): Promise<T> {
  const [res] = await Promise.allSettled([promise]);
  if (res !== undefined && res.status === "fulfilled") return res.value;
  const reason = res?.status === "rejected"
    ? (res.reason instanceof Error ? res.reason.message : String(res.reason))
    : "unknown";
  console.warn(`bpif: ${label} unavailable`, reason);
  return fallback;
}

interface RowBuildContext {
  inav: Map<string, InavQuote>;
  fxRates: Record<string, number>;
  anchors: { d1m: AnchorSlice; d3m: AnchorSlice; d1y: AnchorSlice };
  benchById: Map<BpifBenchmarkId, BpifBenchmarkSummary>;
}

function buildRowMetrics(
  secid: string,
  shortName: string,
  raw: RawFundCandidate | undefined,
  ctx: RowBuildContext,
): BpifRowMetrics {
  const { category, benchmarkId } = classifyBpifCategory(secid, shortName);
  const livePrice = raw && raw.priceRub > 0 ? raw.priceRub : null;
  const prev = raw?.prevPriceRub ?? null;
  const eodPrice = prev !== null && prev > 0 ? prev : livePrice;
  let match = matchBpifInav(secid, ctx.inav, ctx.fxRates);
  let inavRub = match?.inavRub ?? null;
  const premiumPct = computePremiumPct(livePrice, inavRub);
  if (premiumPct === null && livePrice !== null && inavRub !== null) {
    match = null; // sanity guard: битый iNAV (PRIE +24690 %) — гасим iNAV и премию
    inavRub = null;
  }
  const spreadPct = computeSpreadPct(raw?.bid ?? null, raw?.ask ?? null, livePrice);
  const return1mPct = computeBpifReturn(eodPrice, ctx.anchors.d1m.prices.get(secid) ?? null);
  const return3mPct = computeBpifReturn(eodPrice, ctx.anchors.d3m.prices.get(secid) ?? null);
  const return1yPct = computeBpifReturn(eodPrice, ctx.anchors.d1y.prices.get(secid) ?? null);
  const annualized3mPct = category === "money_market" ? computeAnnualizedReturn(return3mPct, DAYS_3M) : null;
  const bench = benchmarkId ? ctx.benchById.get(benchmarkId) : undefined;
  const trackingDiff1yPp = computeTrackingDiffPp(return1yPct, bench?.return1yPct ?? null);
  const anomalies = detectBpifAnomalies({ category, premiumPct, spreadPct, trackingDiff1yPp });
  return {
    category,
    benchmarkId,
    inavId: match?.inavId ?? null,
    inavRub,
    inavCurrency: match?.inavCurrency ?? null,
    inavFxConverted: match?.fxConverted ?? false,
    premiumPct,
    spreadPct,
    return1mPct,
    return3mPct,
    return1yPct,
    annualized3mPct,
    trackingDiff1yPp,
    anomalies,
  };
}

/** Обогащение строк фондов метриками БПИФ; частичный сбой не роняет маршрут. */
export async function enrichFundsWithBpif(
  items: ScreenerItem[],
  rawRows: RawFundCandidate[],
  refresh = false,
): Promise<BpifEnrichment> {
  const today = mskToday();
  const d1m = isoMinusDays(today, DAYS_1M);
  const d3m = isoMinusDays(today, DAYS_3M);
  const d1y = isoMinusDays(today, DAYS_1Y);
  const expectedIds = items.map((item) => item.secid);
  const emptyBoard: LoadedBoard<Map<string, InavQuote>> = { data: new Map(), stale: true };
  const emptySlice: LoadedBoard<AnchorSlice> = { data: { date: null, prices: new Map() }, stale: true };
  const [inavBoard, fxRates, benchmarks, a1m, a3m, a1y] = await Promise.all([
    settle(fetchLiveInavMap(refresh), emptyBoard, "iNAV markets/index"),
    settle(fetchFxRates(), {}, "CBR FX rates"),
    settle(loadBenchmarkSummaries(d1m, d3m, d1y, refresh), [], "benchmarks"),
    settle(fetchAnchorBoardPrices(d1m, expectedIds, refresh), emptySlice, "anchor 1M"),
    settle(fetchAnchorBoardPrices(d3m, expectedIds, refresh), emptySlice, "anchor 3M"),
    settle(fetchAnchorBoardPrices(d1y, expectedIds, refresh), emptySlice, "anchor 1Y"),
  ]);
  const ctx: RowBuildContext = {
    inav: inavBoard.data,
    fxRates,
    benchById: new Map(benchmarks.map((b) => [b.id, b])),
    anchors: { d1m: a1m.data, d3m: a3m.data, d1y: a1y.data },
  };
  const rawBySecid = new Map(rawRows.map((row) => [row.secid, row]));
  const rows = items.map((item) => {
    const raw = rawBySecid.get(item.secid);
    const name = raw?.secName ?? item.secName ?? item.shortName;
    return { ...item, bpif: buildRowMetrics(item.secid, name, raw, ctx) };
  });
  return { rows, bpifBenchmarks: benchmarks };
}
