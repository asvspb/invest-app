/**
 * @fileoverview `/api/portfolio/history-matrix` (TD-22, spec-portfolio-iter2 §2; Batch 3 §3.1).
 * Aligns six daily series by common dates with the CBR +1-day publication lag folded in,
 * converts closes to returns and degrades to the embedded preset snapshot with stale: true
 * instead of ever returning 500.
 */

import type { Express, Request, Response } from "express";
import { HISTORICAL_EPISODES } from "../src/shared/portfolio-presets";
import type { AssetClassId } from "../src/shared/advisor-types";
import {
  readHistoryRows,
  refreshMarketHistory,
  STORED_SERIES_IDS,
  type HistoryRow,
  type StoredSeriesId,
} from "./market-history";

export type HistorySource = "sqlite" | "snapshot_fallback";
export type StaleReason = "upstream_unavailable" | "empty_table" | "old_data";

export interface HistoryMatrix {
  asOfDate: string;
  /** Empty for the preset fallback: the snapshot stores returns without exact dates. */
  dates: string[];
  returns: Record<AssetClassId, number[]>;
  source: HistorySource;
  stale: boolean;
  staleReason?: StaleReason;
}

export interface HistoryOptions {
  today: string;
  days?: number;
  upstreamError?: string;
  minCommonDays?: number;
}

const DEFAULT_DAYS = 1250;
const MIN_DAYS = 60;
const MAX_DAYS = 2500;
const MIN_COMMON_DAYS = 60;
const STALE_TRADING_DAYS = 5;
const FALLBACK_EPISODE_ID = "2022";
const MS_PER_DAY = 86_400_000;
/** CBR publication may lag a MOEX trading day by up to a week (holidays). */
const CBR_LAG_MAX_DAYS = 7;

function emptyReturns(): Record<AssetClassId, number[]> {
  return {
    money_market: [], ofz_pd_ladder: [], corporate_bonds: [], replacement_bonds: [],
    gold: [], index_equities: [], bank_deposits: [],
  };
}

/** Embedded 2022 snapshot as the last-resort response (returns only, no exact dates). */
export function buildPresetFallback(): HistoryMatrix {
  const episode = HISTORICAL_EPISODES.find((item) => item.id === FALLBACK_EPISODE_ID)
    ?? HISTORICAL_EPISODES[0]!;
  const returns = emptyReturns();
  for (const id of Object.keys(returns) as AssetClassId[]) {
    const source = id === "bank_deposits" ? "money_market" : id;
    returns[id] = [...(episode.returns[source] ?? [])];
  }
  return {
    asOfDate: episode.endDate,
    dates: [],
    returns,
    source: "snapshot_fallback",
    stale: true,
    staleReason: "empty_table",
  };
}

function tradingDaysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return 0;
  let days = 0;
  for (let time = from + MS_PER_DAY; time <= to; time += MS_PER_DAY) {
    const weekday = new Date(time).getUTCDay();
    if (weekday !== 0 && weekday !== 6) days += 1;
  }
  return days;
}

/** CBR-sourced series: qualified source wins; legacy rows fall back per class (§3.1). */
export function isCbrSeries(row: Pick<HistoryRow, "series_id" | "source">): boolean {
  if (row.source) return row.source.startsWith("cbr");
  return row.series_id === "replacement_bonds" || row.series_id === "gold";
}

function commonDatesOf(maps: Array<Map<string, number> | undefined>): string[] | null {
  let common: string[] | null = null;
  for (const series of maps) {
    if (!series) return null;
    const dates = [...series.keys()];
    common = common === null ? dates : common.filter((date) => series.has(date));
    if (common.length === 0) return null;
  }
  return common?.sort() ?? null;
}

/**
 * §3.1: CBR publishes "for tomorrow", so the value of a CBR series on MOEX trading day t
 * is the first publication d with t < d ≤ t + 7 calendar days. Pure: SQLite dates are
 * never mutated — the shift lives only in this builder.
 */
export function alignCbrToMarketDates(
  marketDates: string[],
  cbrDates: string[],
  cbrCloses: Map<string, number>,
): { dates: string[]; values: Map<string, number> } {
  const sorted = [...cbrDates].sort();
  const values = new Map<string, number>();
  const dates: string[] = [];
  let cursor = 0;
  for (const marketDate of marketDates) {
    const t = Date.parse(`${marketDate}T00:00:00Z`);
    while (cursor < sorted.length
      && Date.parse(`${sorted[cursor]}T00:00:00Z`) <= t) {
      cursor += 1;
    }
    const candidate = sorted[cursor];
    if (!candidate) break;
    const lag = Date.parse(`${candidate}T00:00:00Z`) - t;
    if (lag > CBR_LAG_MAX_DAYS * MS_PER_DAY) continue;
    const close = cbrCloses.get(candidate);
    if (close === undefined) continue;
    dates.push(marketDate);
    values.set(marketDate, close);
  }
  return { dates, values };
}

/** Pure response builder: rows → aligned daily returns, or the fallback snapshot. */
export function assembleHistoryMatrix(
  rows: HistoryRow[],
  fallback: HistoryMatrix | null,
  options: HistoryOptions,
): HistoryMatrix {
  const minCommonDays = options.minCommonDays ?? MIN_COMMON_DAYS;
  const market = new Map<StoredSeriesId, Map<string, number>>();
  const cbr = new Map<StoredSeriesId, Map<string, number>>();
  for (const row of rows) {
    if (!STORED_SERIES_IDS.includes(row.series_id as StoredSeriesId)) continue;
    if (!Number.isFinite(row.close) || row.close <= 0) continue;
    const target = isCbrSeries(row) ? cbr : market;
    let series = target.get(row.series_id as StoredSeriesId);
    if (!series) {
      series = new Map();
      target.set(row.series_id as StoredSeriesId, series);
    }
    series.set(row.trade_date, row.close);
  }
  // §3.1: trading-day calendar is the intersection of the non-CBR series only.
  const marketIds = STORED_SERIES_IDS.filter((id) => market.has(id));
  const marketMaps = marketIds.map((id) => market.get(id)!);
  let dates = commonDatesOf(marketMaps);
  if (!dates || dates.length < minCommonDays + 1) {
    const empty = fallback ?? { ...buildPresetFallback(), returns: emptyReturns(), asOfDate: options.today };
    return { ...empty, stale: true, staleReason: empty.staleReason ?? "empty_table" };
  }
  for (const [id, series] of cbr) {
    const aligned = alignCbrToMarketDates(dates, [...series.keys()], series);
    const alignedSet = new Set(aligned.dates);
    dates = dates.filter((date) => alignedSet.has(date));
    market.set(id, aligned.values);
  }
  // Any series entirely missing (e.g. gold rows absent) → the matrix is not buildable.
  if (STORED_SERIES_IDS.some((id) => !market.has(id))) {
    const empty = fallback ?? { ...buildPresetFallback(), returns: emptyReturns(), asOfDate: options.today };
    return { ...empty, stale: true, staleReason: empty.staleReason ?? "empty_table" };
  }
  if (dates.length < minCommonDays + 1) {
    const empty = fallback ?? { ...buildPresetFallback(), returns: emptyReturns(), asOfDate: options.today };
    return { ...empty, stale: true, staleReason: empty.staleReason ?? "empty_table" };
  }

  const returns = emptyReturns();
  const returnDates: string[] = [];
  for (let i = 1; i < dates.length; i += 1) {
    const previous = dates[i - 1]!;
    const current = dates[i]!;
    returnDates.push(current);
    for (const id of STORED_SERIES_IDS) {
      const series = market.get(id)!;
      const before = series.get(previous) ?? 0;
      const after = series.get(current) ?? 0;
      returns[id].push(before > 0 ? after / before - 1 : 0);
    }
  }
  returns.bank_deposits = [...returns.money_market];

  const limit = Math.max(MIN_DAYS, Math.min(MAX_DAYS, options.days ?? DEFAULT_DAYS));
  const asOfDate = dates[dates.length - 1]!;
  const tailDates = returnDates.slice(-limit);
  const tailReturns = emptyReturns();
  for (const id of Object.keys(tailReturns) as AssetClassId[]) {
    tailReturns[id] = returns[id].slice(-limit);
  }
  const staleReason: StaleReason | undefined = options.upstreamError
    ? "upstream_unavailable"
    : tradingDaysBetween(asOfDate, options.today) > STALE_TRADING_DAYS ? "old_data" : undefined;
  return {
    asOfDate,
    dates: tailDates,
    returns: tailReturns,
    source: "sqlite",
    stale: staleReason !== undefined,
    ...(staleReason ? { staleReason } : {}),
  };
}

export function mskToday(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

function parseDays(value: unknown): number {
  const days = Number(value);
  if (!Number.isFinite(days)) return DEFAULT_DAYS;
  return Math.max(MIN_DAYS, Math.min(MAX_DAYS, Math.round(days)));
}

export function registerPortfolioHistoryRoutes(app: Express): void {
  app.get("/api/portfolio/history-matrix", async (req: Request, res: Response) => {
    const days = parseDays(req.query.days);
    let upstreamError: string | undefined;
    if (req.query.refresh === "1" || req.query.refresh === "true") {
      const result = await refreshMarketHistory();
      upstreamError = result.failed.length > 0
        ? `refresh failed: ${result.failed.join(", ")}`
        : undefined;
    }
    try {
      const matrix = assembleHistoryMatrix(readHistoryRows(), buildPresetFallback(), {
        today: mskToday(),
        days,
        upstreamError,
      });
      res.json(matrix);
    } catch (error) {
      // SQLite read failure must not become a 5xx: serve the embedded snapshot.
      console.error("history-matrix: sqlite read failed", (error as Error).message);
      res.json(buildPresetFallback());
    }
  });
}
