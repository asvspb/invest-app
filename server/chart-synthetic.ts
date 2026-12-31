/**
 * @fileoverview On-the-fly synthetic macro ratios & spreads assembled from
 * existing loadChartSeries results (docs/plan-synthetic-ratios.md §1A.3).
 *
 * INVARIANT TD-49: never imports writeDailyCandles, writeFeedMeta, or
 * quote-scheduler/cachedQuote — synthetic series are NEVER written to SQLite.
 */

import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import type { DailyCandle } from "../src/shared/candles-aggregate";
import {
  computeSyntheticDailySeries,
  computeSyntheticStats,
  getSyntheticSpec,
  SYNTHETIC_SPECS,
  type SyntheticSpec,
  type SyntheticStatsPayload,
} from "../src/shared/synthetic-series";
import { getDb } from "./db";
import { loadChartSeries, type ChartFeedResult } from "./chart-feed";
import { registerMarketStressRoute } from "./market-stress";
import { registerMarketBreadthRoute } from "./market-breadth";
import { registerMarketValuationRoute } from "./market-valuation";
import { registerMarketMacroRegimeRoute } from "./market-macro-regime";
import { registerRmliRoutes } from "./rmli-routes";
import { registerGliRoutes } from "./gli-routes";

export interface SyntheticChartFeedResult extends ChartFeedResult {
  synthetic: SyntheticStatsPayload;
}

export interface MarketRatioItem extends SyntheticStatsPayload {
  stale: boolean;
  revalidating: boolean;
  lagDays: number;
  error?: string;
}

export interface MarketRatiosSnapshot {
  asOf: string;
  items: MarketRatioItem[];
}

function latestIso(dates: Array<string | null>): string | null {
  let latest: string | null = null;
  for (const d of dates) {
    if (d !== null && (latest === null || d > latest)) latest = d;
  }
  return latest;
}

function assembleFromLegs(
  spec: SyntheticSpec,
  legResults: ChartFeedResult[],
): SyntheticChartFeedResult {
  const legMap: Record<string, DailyCandle[] | undefined> = {};
  for (let i = 0; i < spec.legs.length; i += 1) {
    const leg = spec.legs[i];
    const result = legResults[i];
    if (leg && result) legMap[leg] = result.points;
  }
  const dailyPoints = computeSyntheticDailySeries(spec, legMap);
  const synthetic = computeSyntheticStats(spec, dailyPoints);
  return {
    points: dailyPoints,
    cached: legResults.every((r) => r.cached),
    stale: legResults.some((r) => r.stale),
    revalidating: legResults.some((r) => r.revalidating),
    source: "synthetic",
    lagDays: Math.max(0, ...legResults.map((r) => r.lagDays)),
    lastFetchedAt: latestIso(legResults.map((r) => r.lastFetchedAt)),
    seriesKind: "line",
    unit: spec.unit,
    splitAdjustments: [],
    synthetic,
  };
}

/**
 * Load a synthetic series on the fly from its base legs (auto provider only).
 * Never writes to chart_candles_daily or chart_feed_meta (TD-49).
 */
export async function loadSyntheticChartSeries(
  db: Database.Database,
  ticker: string,
  options: { refresh?: boolean } = {},
): Promise<SyntheticChartFeedResult> {
  const spec = getSyntheticSpec(ticker);
  if (!spec) throw new Error(`unknown synthetic ticker: ${ticker}`);
  const legResults = await Promise.all(
    spec.legs.map((leg) => loadChartSeries(db, leg, { refresh: options.refresh })),
  );
  return assembleFromLegs(spec, legResults);
}

/**
 * Lightweight snapshot of all synthetic macro ratios for GET /api/market/ratios.
 * Loads each unique base leg once via Promise.allSettled so one failing leg
 * never breaks the other ratios.
 */
export async function loadMarketRatiosSnapshot(
  db: Database.Database,
  options: { refresh?: boolean } = {},
): Promise<MarketRatiosSnapshot> {
  const uniqueLegs = [...new Set(SYNTHETIC_SPECS.flatMap((s) => [...s.legs]))];
  const settled = await Promise.allSettled(
    uniqueLegs.map((leg) => loadChartSeries(db, leg, { refresh: options.refresh })),
  );
  const legMap = new Map<string, ChartFeedResult>();
  for (let i = 0; i < uniqueLegs.length; i += 1) {
    const leg = uniqueLegs[i];
    const outcome = settled[i];
    if (leg && outcome && outcome.status === "fulfilled") legMap.set(leg, outcome.value);
  }

  const items: MarketRatioItem[] = SYNTHETIC_SPECS.map((spec) => {
    const results: ChartFeedResult[] = [];
    let failed = false;
    for (const leg of spec.legs) {
      const r = legMap.get(leg);
      if (!r) {
        failed = true;
        break;
      }
      results.push(r);
    }
    if (failed) {
      const stats = computeSyntheticStats(spec, []);
      return { ...stats, stale: true, revalidating: false, lagDays: 0, error: "нет данных" };
    }
    const assembled = assembleFromLegs(spec, results);
    return {
      ...assembled.synthetic,
      stale: assembled.stale,
      revalidating: assembled.revalidating,
      lagDays: assembled.lagDays,
    };
  });

  return { asOf: new Date().toISOString(), items };
}

export function registerMarketRatiosRoute(app: Express, db?: Database.Database): void {
  registerRmliRoutes(app, db);
  registerGliRoutes(app, db);
  registerMarketStressRoute(app, db);
  registerMarketBreadthRoute(app, db);
  registerMarketValuationRoute(app, db);
  registerMarketMacroRegimeRoute(app, db);
  app.get("/api/market/ratios", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const snapshot = await loadMarketRatiosSnapshot(db ?? getDb(), {
        refresh: req.query.refresh === "true",
      });
      res.json(snapshot);
    } catch (err) {
      console.error("Market ratios failed:", (err as Error).message);
      res.status(502).json({ error: "market ratios unavailable" });
    }
  });
}
