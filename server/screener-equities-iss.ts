/**
 * @fileoverview Cached MOEX ISS loaders for Russian equities (TQBR), dividends and indices (Stage 2).
 * Uses concurrency pool (limit 4), 60-min TTL cache, and stale fallback.
 */

import { fetchWithTimeout } from "./http";
import { getDb } from "./db";
import { loadDividends } from "./chart-dividends";
import { getCachedKeyRate } from "./key-rate-state";
import { loadCached, loadOfzBoard, type LoadedBoard } from "./screener-iss";
import { cell, num, pickVolumeRub, readIssTable, txt } from "./screener-parse";
import { SECTOR_WATCHLIST } from "../src/shared/sector-rules";
import { EQUITY_PASSPORTS } from "../src/shared/screener-equity-registry";
import type { DividendRecord } from "../src/shared/chart-total-return";
import type {
  EquityDividendItem,
  EquitySeriesPoint,
  RawBondCandidate,
  RawEquityCandidate,
  RawIndexInput,
} from "../src/shared/screener-types";

const ISS_ROOT = "http://iss.moex.com/iss";
const CONCURRENCY_LIMIT = 4;
const HISTORY_CALENDAR_DAYS = 380;
const PAGE_SIZE = 100;
const EQUITY_TTL_MS = 60 * 60_000;

async function fetchJson(path: string): Promise<unknown> {
  const resp = await fetchWithTimeout(`${ISS_ROOT}${path}`);
  if (!resp.ok) throw new Error(`MOEX ISS HTTP ${resp.status}`);
  return resp.json();
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  async function worker(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await fn(items[idx]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

async function fetchSeries(engineMarketPath: string, secid: string): Promise<EquitySeriesPoint[]> {
  const till = new Date().toLocaleDateString("sv-SE");
  const from = new Date(Date.now() - HISTORY_CALENDAR_DAYS * 86_400_000).toLocaleDateString("sv-SE");
  const byDate = new Map<string, EquitySeriesPoint>();
  for (let start = 0; start < 400; start += PAGE_SIZE) {
    const raw = await fetchJson(
      `/history/${engineMarketPath}/securities/${encodeURIComponent(secid)}.json`
      + `?iss.meta=off&from=${from}&till=${till}&history.columns=TRADEDATE,CLOSE,VALUE&start=${start}`,
    );
    const tbl = readIssTable(raw, "history");
    if (!tbl || tbl.rows.length === 0) break;
    for (const row of tbl.rows) {
      const date = txt(cell(row, tbl.columns, "TRADEDATE"));
      const close = num(cell(row, tbl.columns, "CLOSE"));
      const valueRub = num(cell(row, tbl.columns, "VALUE")) ?? undefined;
      if (date && close !== null && close > 0) byDate.set(date, { date, close, valueRub });
    }
    if (tbl.rows.length < PAGE_SIZE) break;
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/** Дивиденды dohod.ru (loadDividends) → контракт скринера EquityDividendItem[]. */
export function toEquityDividendItems(rows: readonly DividendRecord[]): EquityDividendItem[] {
  return rows
    .filter((d) => d.registryCloseDate && d.value > 0)
    .map((d) => ({ registryCloseDate: d.registryCloseDate, value: d.value, currencyId: d.currency }));
}

async function fetchDividends(secid: string): Promise<EquityDividendItem[]> {
  const ticker = secid.endsWith(".TQBR") ? secid : `${secid}.TQBR`;
  const res = await loadDividends(getDb(), ticker);
  return res.supported ? toEquityDividendItems(res.dividends) : [];
}

interface TqbrQuote {
  secid: string;
  isin: string | null;
  shortName: string;
  priceRub: number;
  lotSize: number;
  listLevel: number;
  dailyVolumeRub: number;
  bid: number | null;
  ask: number | null;
}

function parseTqbrBoard(raw: unknown): TqbrQuote[] {
  const secTbl = readIssTable(raw, "securities");
  const mdTbl = readIssTable(raw, "marketdata");
  if (!secTbl || !mdTbl) return [];
  const mdMap = new Map<string, unknown[]>();
  for (const r of mdTbl.rows) {
    const id = txt(cell(r, mdTbl.columns, "SECID"));
    if (id) mdMap.set(id, r);
  }
  const out: TqbrQuote[] = [];
  for (const sec of secTbl.rows) {
    const secid = txt(cell(sec, secTbl.columns, "SECID"));
    if (!secid) continue;
    const listLevel = num(cell(sec, secTbl.columns, "LISTLEVEL")) ?? 3;
    if (!EQUITY_PASSPORTS[secid] && listLevel !== 1) continue;
    const md = mdMap.get(secid) ?? [];
    out.push({
      secid,
      isin: txt(cell(sec, secTbl.columns, "ISIN")),
      shortName: txt(cell(sec, secTbl.columns, "SHORTNAME")) ?? secid,
      priceRub: num(cell(md, mdTbl.columns, "LAST")) ?? num(cell(md, mdTbl.columns, "MARKETPRICE")) ?? num(cell(sec, secTbl.columns, "PREVPRICE")) ?? 0,
      lotSize: num(cell(sec, secTbl.columns, "LOTSIZE")) ?? 1,
      listLevel,
      dailyVolumeRub: pickVolumeRub(md, mdTbl.columns),
      bid: num(cell(md, mdTbl.columns, "BID")),
      ask: num(cell(md, mdTbl.columns, "OFFER")),
    });
  }
  return out;
}

function shouldLoadEquityDetails(q: TqbrQuote): boolean {
  const passport = EQUITY_PASSPORTS[q.secid];
  return q.priceRub > 0
    && q.listLevel === 1
    && passport !== undefined
    && (passport.debtTier === "LOW" || passport.debtTier === "MODERATE");
}

export async function loadEquitiesBoard(
  refresh: boolean,
): Promise<LoadedBoard<{ rows: RawEquityCandidate[]; imoexSeries: EquitySeriesPoint[] }>> {
  return loadCached("board:EQUITIES_STAGE2", async () => {
    const [tqbrRaw, imoexSeries] = await Promise.all([
      fetchJson("/engines/stock/markets/shares/boards/TQBR/securities.json?iss.meta=off&iss.only=securities,marketdata"),
      fetchSeries("engines/stock/markets/index", "IMOEX"),
    ]);
    const quotes = parseTqbrBoard(tqbrRaw);
    const eligible = quotes.filter(shouldLoadEquityDetails);
    const rejected = quotes.filter((q) => !shouldLoadEquityDetails(q))
      .map((q): RawEquityCandidate => ({ ...q, history: [], dividends: [] }));
    const loaded = await mapPool(eligible, CONCURRENCY_LIMIT, async (q): Promise<RawEquityCandidate> => {
      const history = await fetchSeries("engines/stock/markets/shares/boards/TQBR", q.secid).catch(() => []);
      return { ...q, history, dividends: [] };
    });
    // Дивиденды — последовательно (кеш chart_dividends; промахи к dohod.ru без шторма), сбой бумаги не валит скринер.
    for (const row of loaded) {
      row.dividends = await fetchDividends(row.secid).catch(() => []);
    }
    return { rows: [...loaded, ...rejected], imoexSeries };
  }, refresh, EQUITY_TTL_MS);
}

const MACRO_INDEX_DEFS: ReadonlyArray<{ secid: string; nameRu: string; kind: RawIndexInput["kind"] }> = [
  { secid: "MCFTR", nameRu: "IMOEX полной доходности (MCFTR)", kind: "macro" },
  { secid: "RGBITR", nameRu: "ОФЗ полной доходности (RGBITR)", kind: "macro" },
  { secid: "RUCBTRAA3YNS", nameRu: "Корпоративные бонды AAA 1–3 г. (RUCBTRAA3YNS)", kind: "macro" },
];

const SECTOR_NAMES_RU: Record<string, string> = {
  MOEXEU: "Сектор: Электроэнергетика",
  MOEXIT: "Сектор: IT",
  MOEXOG: "Сектор: Нефть и газ",
  MOEXMM: "Сектор: Металлы и добыча",
  MOEXCN: "Сектор: Потребсектор",
  MOEXFN: "Сектор: Финансы",
};

async function fetchRusfarRate(): Promise<{ rate: number; fallbackUsed: boolean }> {
  try {
    const raw = await fetchJson("/engines/stock/markets/index/securities/RUSFAR.json?iss.meta=off&iss.only=marketdata");
    const md = readIssTable(raw, "marketdata");
    const row = md?.rows[0] ?? [];
    for (const k of ["CURRENTVALUE", "LASTVALUE", "LAST"]) {
      const val = md ? num(cell(row, md.columns, k)) : null;
      if (val !== null && val > 0) return { rate: val, fallbackUsed: false };
    }
  } catch (err) {
    console.warn("fetchRusfarRate failed, using CBR key rate:", (err as Error).message);
  }
  return { rate: getCachedKeyRate(), fallbackUsed: true };
}

async function loadOfzSafe(refresh: boolean): Promise<{ rows: RawBondCandidate[]; stale: boolean }> {
  try {
    const res = await loadOfzBoard(refresh);
    return { rows: res.data, stale: res.stale };
  } catch (err) {
    console.warn("loadIndicesBoard: OFZ board unavailable:", (err as Error).message);
    return { rows: [], stale: true };
  }
}

export async function loadIndicesBoard(
  refresh: boolean,
): Promise<LoadedBoard<{
  indices: RawIndexInput[];
  imoexSeries: EquitySeriesPoint[];
  rusfarAnnualPct: number;
  rusfarFallbackUsed: boolean;
  ofzRows: RawBondCandidate[];
  ofzStale: boolean;
}>> {
  return loadCached("board:INDICES_STAGE2", async () => {
    const targets: Array<{ secid: string; nameRu: string; kind: RawIndexInput["kind"] }> = [
      ...MACRO_INDEX_DEFS,
      ...SECTOR_WATCHLIST.map((s) => ({
        secid: s.moexTicker,
        nameRu: SECTOR_NAMES_RU[s.moexTicker] ?? s.moexTicker,
        kind: "sector" as const,
      })),
    ];
    const [imoexSeries, rusfar, ofz, loaded] = await Promise.all([
      fetchSeries("engines/stock/markets/index", "IMOEX"),
      fetchRusfarRate(),
      loadOfzSafe(refresh),
      mapPool(targets, CONCURRENCY_LIMIT, async (t): Promise<RawIndexInput> => ({
        secid: t.secid,
        nameRu: t.nameRu,
        kind: t.kind,
        series: await fetchSeries("engines/stock/markets/index", t.secid).catch(() => []),
      })),
    ]);
    const bench: RawIndexInput = { secid: "RUSFAR", nameRu: "Ставка денежного рынка RUSFAR", kind: "benchmark", series: [] };
    return {
      indices: [bench, ...loaded],
      imoexSeries,
      rusfarAnnualPct: rusfar.rate,
      rusfarFallbackUsed: rusfar.fallbackUsed,
      ofzRows: ofz.rows,
      ofzStale: ofz.stale,
    };
  }, refresh, EQUITY_TTL_MS);
}
