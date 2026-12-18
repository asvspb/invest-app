/**
 * @fileoverview MOEX ISS history loader for the BPIF history card:
 * fund price (TQBR + TQTF merge), iNAV (board INAV, FX → ₽ via CBR),
 * benchmark series and 1h RAM cache with in-flight dedup + stale fallback.
 */

import { getDb } from "./db";
import { fetchWithTimeout } from "./http";
import { loadCached } from "./screener-iss";
import { loadCbrFxHistory } from "./cbr-fx-history";
import { loadBenchmarkHistorySeries } from "./screener-bpif-bench";
import { readIssTable } from "./screener-parse";
import { parseIssHistoryPoints, isoMinusDays, readCursorTotal } from "./screener-bpif-parse";
import { BPIF_UI_TEXT, DAYS_1Y, type BpifBenchmarkId } from "../src/shared/screener-bpif";
import {
  convertInavToRub,
  type BpifHistoryPoint,
  type BpifHistoryResponse,
} from "../src/shared/screener-bpif-history";

const ISS_ROOT = "http://iss.moex.com/iss";
const HISTORY_FETCH_DAYS = DAYS_1Y + 20;
const HISTORY_PAGE_LIMIT = 100;
const HISTORY_MAX_PAGES = 6;
const HISTORY_TTL_MS = 60 * 60 * 1000;
const HISTORY_CACHE_MAX_ENTRIES = 40;
const PRICE_COLUMNS = "TRADEDATE,CLOSE,LEGALCLOSEPRICE,WAPRICE";
const INAV_COLUMNS = "TRADEDATE,CLOSE";
const SECID_RE = /^[A-Z0-9]{1,12}$/;
const INAV_ID_RE = /^[A-Z0-9]{1,16}$/;
const CURRENCY_RE = /^(RUB|SUR|USD|EUR|CNY|CHF|GBP|AED)$/;
const BENCHMARK_IDS: ReadonlySet<string> = new Set([
  "RUSFARIND", "MCFTR", "RGBITR", "RUCBITR1Y", "GLDRUB_TOM",
]);

export interface BpifHistoryQuery {
  secid: string;
  inavId: string | null;
  inavCurrency: string | null;
  benchmarkId: BpifBenchmarkId | null;
}

/** Валидация query-параметров маршрута (недоверенный ввод → 400). */
export function parseBpifHistoryQuery(params: Record<string, unknown>): BpifHistoryQuery | null {
  const secidRaw = typeof params.secid === "string" ? params.secid.trim().toUpperCase() : "";
  if (!SECID_RE.test(secidRaw)) return null;
  const inavRaw = typeof params.inavId === "string" ? params.inavId.trim().toUpperCase() : "";
  if (inavRaw !== "" && !INAV_ID_RE.test(inavRaw)) return null;
  const curRaw = typeof params.inavCurrency === "string" ? params.inavCurrency.trim().toUpperCase() : "";
  if (curRaw !== "" && !CURRENCY_RE.test(curRaw)) return null;
  const benchRaw = typeof params.benchmarkId === "string" ? params.benchmarkId.trim().toUpperCase() : "";
  if (benchRaw !== "" && !BENCHMARK_IDS.has(benchRaw)) return null;
  return {
    secid: secidRaw,
    inavId: inavRaw === "" ? null : inavRaw,
    inavCurrency: inavRaw === "" ? null : curRaw === "" ? "RUB" : curRaw,
    benchmarkId: benchRaw === "" ? null : benchRaw as BpifBenchmarkId,
  };
}

function mskToday(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

async function fetchPagedSeries(
  urlBase: string,
  columns: string,
  from: string,
  till: string,
): Promise<BpifHistoryPoint[]> {
  const byDate = new Map<string, number>();
  for (let page = 0; page < HISTORY_MAX_PAGES; page++) {
    const start = page * HISTORY_PAGE_LIMIT;
    const url = `${urlBase}?from=${from}&till=${till}&iss.meta=off&limit=${HISTORY_PAGE_LIMIT}`
      + `&start=${start}&history.columns=${columns}`;
    const resp = await fetchWithTimeout(url);
    if (!resp.ok) throw new Error(`MOEX ISS HTTP ${resp.status}`);
    const raw = await resp.json();
    for (const point of parseIssHistoryPoints(raw)) byDate.set(point.date, point.close);
    const tbl = readIssTable(raw, "history");
    const pageRows = tbl?.rows.length ?? 0;
    const total = readCursorTotal(raw);
    const done = total > 0 ? start + HISTORY_PAGE_LIMIT >= total : pageRows < HISTORY_PAGE_LIMIT;
    if (done) break;
  }
  return [...byDate.entries()]
    .map(([date, close]) => ({ date, close }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Слияние досок: primary (TQBR) перекрывает secondary (TQTF) на тех же датах. */
export function mergePriceSeries(
  primary: BpifHistoryPoint[],
  secondary: BpifHistoryPoint[],
): BpifHistoryPoint[] {
  const byDate = new Map<string, number>();
  for (const point of secondary) if (point.close > 0) byDate.set(point.date, point.close);
  for (const point of primary) if (point.close > 0) byDate.set(point.date, point.close);
  return [...byDate.entries()]
    .map(([date, close]) => ({ date, close }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

async function loadPriceHistory(secid: string, from: string, till: string): Promise<BpifHistoryPoint[]> {
  const base = `${ISS_ROOT}/history/engines/stock/markets/shares/boards`;
  const [tqbr, tqtf] = await Promise.allSettled([
    fetchPagedSeries(`${base}/TQBR/securities/${secid}.json`, PRICE_COLUMNS, from, till),
    fetchPagedSeries(`${base}/TQTF/securities/${secid}.json`, PRICE_COLUMNS, from, till),
  ]);
  // TQBR — основной ряд: его сбой не маскируем обрезанной TQTF-историей и не кешируем.
  if (tqbr.status === "rejected") {
    const reason = tqbr.reason instanceof Error ? tqbr.reason : new Error("price history unavailable");
    console.warn(`bpif history: TQBR ${secid} failed`, reason.message);
    throw reason;
  }
  if (tqtf.status === "rejected") {
    console.warn(`bpif history: TQTF ${secid} failed`, (tqtf.reason as Error).message);
  }
  return mergePriceSeries(
    tqbr.value,
    tqtf.status === "fulfilled" ? tqtf.value : [],
  );
}

interface InavResult { points: BpifHistoryPoint[]; fxConverted: boolean }

async function loadInavHistory(
  query: BpifHistoryQuery,
  from: string,
  till: string,
  refresh: boolean,
): Promise<InavResult> {
  if (query.inavId === null) return { points: [], fxConverted: false };
  const url = `${ISS_ROOT}/history/engines/stock/markets/index/securities/${query.inavId}.json`;
  try {
    const raw = await fetchPagedSeries(url, INAV_COLUMNS, from, till);
    const currency = (query.inavCurrency ?? "RUB").toUpperCase();
    if (currency === "RUB" || currency === "SUR") return { points: raw, fxConverted: false };
    try {
      const fxRows = await loadCbrFxHistory(getDb(), currency, from, refresh);
      if (fxRows.length === 0) console.warn(`bpif history: no CBR FX rows for ${currency}`);
      return { points: convertInavToRub(raw, fxRows), fxConverted: true };
    } catch (err) {
      console.warn(`bpif history: FX conversion failed (${currency})`, (err as Error).message);
      return { points: [], fxConverted: false };
    }
  } catch (err) {
    console.warn(`bpif history: iNAV ${query.inavId} failed`, (err as Error).message);
    return { points: [], fxConverted: false };
  }
}

export async function loadBpifHistory(
  query: BpifHistoryQuery,
  refresh = false,
): Promise<BpifHistoryResponse> {
  const key = `bpif:history:${query.secid}:${query.inavId ?? "-"}:${query.inavCurrency ?? "-"}`
    + `:${query.benchmarkId ?? "-"}`;
  const loaded = await loadCached(key, async () => {
    const till = mskToday();
    const from = isoMinusDays(till, HISTORY_FETCH_DAYS);
    const [priceRes, inavRes, benchRes] = await Promise.allSettled([
      loadPriceHistory(query.secid, from, till),
      loadInavHistory(query, from, till, refresh),
      query.benchmarkId ? loadBenchmarkHistorySeries(query.benchmarkId, from, refresh) : Promise.resolve([]),
    ]);
    if (priceRes.status === "rejected") {
      throw priceRes.reason instanceof Error ? priceRes.reason : new Error("price history unavailable");
    }
    if (inavRes.status === "rejected") {
      console.warn(`bpif history: iNAV failed (${query.secid})`, (inavRes.reason as Error).message);
    }
    if (benchRes.status === "rejected") {
      console.warn(`bpif history: benchmark failed (${query.benchmarkId})`, (benchRes.reason as Error).message);
    }
    const inav = inavRes.status === "fulfilled" ? inavRes.value : { points: [], fxConverted: false };
    const benchmark = benchRes.status === "fulfilled" ? benchRes.value : [];
    return {
      secid: query.secid,
      inavId: query.inavId,
      inavCurrency: query.inavCurrency,
      inavFxConverted: inav.fxConverted,
      benchmarkId: query.benchmarkId,
      benchmarkLabel: query.benchmarkId ? BPIF_UI_TEXT.BENCHMARK_LABEL[query.benchmarkId] : null,
      price: priceRes.value,
      inav: inav.points,
      benchmark,
    } satisfies BpifHistoryResponse;
  }, refresh, HISTORY_TTL_MS, HISTORY_CACHE_MAX_ENTRIES);
  return { ...loaded.data, stale: loaded.stale };
}
