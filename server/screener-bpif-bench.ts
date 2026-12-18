/**
 * @fileoverview Benchmark summaries for BPIF monitoring: RUSFARIND/MCFTR from
 * SQLite market_history_daily, RGBITR/RUCBITR1Y/GLDRUB_TOM from MOEX ISS history.
 */

import { fetchWithTimeout } from "./http";
import { readHistoryRows } from "./market-history";
import { loadCached } from "./screener-iss";
import { readIssTable } from "./screener-parse";
import {
  isoMinusDays,
  parseIssHistoryPoints,
  readCursorTotal,
  summarizeBenchmark,
  type SeriesPoint,
} from "./screener-bpif-parse";
import type { BpifBenchmarkId, BpifBenchmarkSummary } from "../src/shared/screener-bpif";

const ISS_ROOT = "http://iss.moex.com/iss";
const ISS_GOLD_HIST = `${ISS_ROOT}/history/engines/currency/markets/selt/boards/CETS/securities/GLDRUB_TOM.json`;
const BPIF_MONITOR_TTL_MS = 60 * 60 * 1000;
const ANCHOR_MAX_LAG_DAYS = 14;
const HISTORY_PAGE_LIMIT = 100;
const MAX_BENCH_PAGES = 6;

const BENCHMARK_IDS: BpifBenchmarkId[] = ["RUSFARIND", "RGBITR", "RUCBITR1Y", "MCFTR", "GLDRUB_TOM"];
/** Два бенчмарка берём из SQLite (реальные ряды), три — из ISS (точные индексы). */
const BENCH_DB_SERIES: Partial<Record<BpifBenchmarkId, string>> = {
  RUSFARIND: "money_market",
  MCFTR: "index_equities",
};
const BENCH_ISS: ReadonlyArray<{ id: BpifBenchmarkId; url: string; columns: string }> = [
  { id: "RGBITR", url: `${ISS_ROOT}/history/engines/stock/markets/index/securities/RGBITR.json`, columns: "TRADEDATE,CLOSE" },
  { id: "RUCBITR1Y", url: `${ISS_ROOT}/history/engines/stock/markets/index/securities/RUCBITR1Y.json`, columns: "TRADEDATE,CLOSE" },
  { id: "GLDRUB_TOM", url: ISS_GOLD_HIST, columns: "TRADEDATE,CLOSE,LEGALCLOSEPRICE" },
];

function mskToday(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

async function fetchJson(url: string): Promise<unknown> {
  const resp = await fetchWithTimeout(url);
  if (!resp.ok) throw new Error(`MOEX ISS HTTP ${resp.status}`);
  return resp.json();
}

async function fetchIssBenchPoints(urlBase: string, columns: string, from: string, till: string): Promise<SeriesPoint[]> {
  const points: SeriesPoint[] = [];
  for (let page = 0; page < MAX_BENCH_PAGES; page++) {
    const start = page * HISTORY_PAGE_LIMIT;
    const url = `${urlBase}?from=${from}&till=${till}&iss.meta=off&start=${start}`
      + `&history.columns=${columns}`;
    const raw = await fetchJson(url);
    points.push(...parseIssHistoryPoints(raw));
    const tbl = readIssTable(raw, "history");
    const pageRows = tbl?.rows.length ?? 0;
    const total = readCursorTotal(raw);
    const done = total > 0 ? start + HISTORY_PAGE_LIMIT >= total : pageRows < HISTORY_PAGE_LIMIT;
    if (done) break;
  }
  return points.sort((a, b) => a.date.localeCompare(b.date));
}

async function loadIssBenchPoints(from: string, till: string, refresh: boolean): Promise<Map<BpifBenchmarkId, SeriesPoint[]>> {
  const loaded = await loadCached("bpif:benches", async () => {
    const map = new Map<BpifBenchmarkId, SeriesPoint[]>();
    for (const def of BENCH_ISS) {
      try {
        map.set(def.id, await fetchIssBenchPoints(def.url, def.columns, from, till));
      } catch (err) {
        console.warn(`bpif: benchmark ${def.id} failed`, (err as Error).message);
        map.set(def.id, []);
      }
    }
    return map;
  }, refresh, BPIF_MONITOR_TTL_MS);
  return loaded.data;
}

function readDbBenchSeries(): Map<string, SeriesPoint[]> {
  const out = new Map<string, SeriesPoint[]>();
  try {
    for (const row of readHistoryRows()) {
      if (!row.series_id || !(row.close > 0)) continue;
      const list = out.get(row.series_id) ?? [];
      list.push({ date: row.trade_date, close: row.close });
      out.set(row.series_id, list);
    }
  } catch (err) {
    console.warn("bpif: market_history_daily read failed", (err as Error).message);
  }
  return out;
}

/** Ряд бенчмарка для карточки истории (1Г-окно, тот же источник, что у сводки). */
export async function loadBenchmarkHistorySeries(
  id: BpifBenchmarkId,
  fromDate: string,
  refresh = false,
): Promise<SeriesPoint[]> {
  const seriesId = BENCH_DB_SERIES[id];
  if (seriesId) {
    return (readDbBenchSeries().get(seriesId) ?? []).filter((point) => point.date >= fromDate);
  }
  try {
    const map = await loadIssBenchPoints(fromDate, mskToday(), refresh);
    return map.get(id) ?? [];
  } catch (err) {
    console.warn(`bpif: history benchmark ${id} failed`, (err as Error).message);
    return [];
  }
}

export async function loadBenchmarkSummaries(
  d1m: string,
  d3m: string,
  d1y: string,
  refresh = false,
): Promise<BpifBenchmarkSummary[]> {
  const from = isoMinusDays(d1y, ANCHOR_MAX_LAG_DAYS);
  let issMap = new Map<BpifBenchmarkId, SeriesPoint[]>();
  try {
    issMap = await loadIssBenchPoints(from, mskToday(), refresh);
  } catch (err) {
    console.warn("bpif: benchmark load failed", (err as Error).message);
  }
  const dbSeries = readDbBenchSeries();
  const anchors = { d1m, d3m, d1y };
  return BENCHMARK_IDS.map((id) => {
    const seriesId = BENCH_DB_SERIES[id];
    const points = seriesId ? dbSeries.get(seriesId) ?? [] : issMap.get(id) ?? [];
    return summarizeBenchmark(id, points, anchors);
  });
}
