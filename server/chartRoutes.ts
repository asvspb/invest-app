/**
 * @fileoverview Daily OHLC chart data: MOEX ISS (IMOEX/RGBI/TQBR shares) and
 * external tickers (Stooq → Yahoo fallback), cached in SQLite with an
 * incremental load from the stored last trade date.
 *
 * GET /api/chart?ticker=...&tf=D|W|M|Y[&days=N][&refresh=true]
 */

import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import { getDb } from "./db";
import { aggregateForTimeframe, isSupportedTicker, loadChartSeries } from "./chart-feed";
import { loadSyntheticChartSeries, registerMarketRatiosRoute } from "./chart-synthetic";
import { isSyntheticTicker } from "../src/shared/synthetic-series";
import { loadDividends } from "./chart-dividends";
import { fetchExternalDaily, hasUsableVolume, isExternalTicker } from "./external-candles";
import { loadRuonia } from "./ruonia";
import { bucketKey, CHART_TIMEFRAMES, type ChartTimeframe, type DailyCandle } from "../src/shared/candles-aggregate";

const DEFAULT_DAYS = 550;
const MIN_DAYS = 30;
const MAX_DAYS = 15000;
const MS_PER_DAY = 86_400_000;

function wantsRefresh(value: unknown): boolean {
  return value === "true" || value === "1";
}

function isTimeframe(value: unknown): value is ChartTimeframe {
  return typeof value === "string" && (CHART_TIMEFRAMES as readonly string[]).includes(value);
}

function clampDays(raw: unknown): number {
  const parsed = Number(raw ?? DEFAULT_DAYS);
  if (!Number.isFinite(parsed)) return DEFAULT_DAYS;
  return Math.min(MAX_DAYS, Math.max(MIN_DAYS, Math.round(parsed)));
}

/** Start of the requested window (calendar days back from the last candle). */
function cutoffDate(lastDate: string, days: number): string {
  return new Date(Date.parse(`${lastDate}T00:00:00Z`) - days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

/** Keep the last `days` calendar days of the daily series (legacy window). */
function sliceByDays(points: DailyCandle[], days: number): DailyCandle[] {
  const last = points[points.length - 1];
  if (!last) return points;
  const cutoff = cutoffDate(last.date, days);
  return points.filter((point) => point.date >= cutoff);
}

/**
 * Bars for the requested timeframe. Daily bars are cut by the window; on W/M/Y
 * the series is aggregated first and the window is aligned to the bucket
 * start, so the leftmost bar is never a partial week/month/year.
 */
function sliceForTimeframe(
  points: DailyCandle[],
  days: number,
  tf: ChartTimeframe,
): DailyCandle[] {
  if (tf === "D") return sliceByDays(points, days);
  const last = points[points.length - 1];
  const first = points[0];
  if (!last || !first) return [];
  const cutoff = cutoffDate(last.date, days);
  const cutoffBucket = bucketKey(cutoff, tf) ?? cutoff;
  return aggregateForTimeframe(points, tf)
    // A bucket that starts before the stored data is incomplete — drop it.
    .filter((bar) => bar.date >= first.date && bar.date >= cutoffBucket);
}

export function registerChartRoutes(app: Express, db?: Database.Database): void {
  app.get("/api/chart", async (req: Request, res: Response) => {
    const ticker = String(req.query.ticker ?? "IMOEX");
    if (!isSupportedTicker(ticker)) {
      res.status(400).json({ error: "unsupported ticker", ticker });
      return;
    }
    const rawTf = req.query.tf ?? "D";
    if (!isTimeframe(rawTf)) {
      res.status(400).json({ error: `tf must be one of: ${CHART_TIMEFRAMES.join(", ")}` });
      return;
    }
    const tf: ChartTimeframe = rawTf;
    const days = clampDays(req.query.days);
    const database = db ?? getDb();

    const provider = typeof req.query.provider === "string" ? req.query.provider : undefined;
    try {
      const refresh = wantsRefresh(req.query.refresh);
      const series = isSyntheticTicker(ticker)
        ? await loadSyntheticChartSeries(database, ticker, { refresh })
        : await loadChartSeries(database, ticker, { refresh, provider });
      const points = sliceForTimeframe(series.points, days, tf);
      res.json({
        ticker,
        tf,
        points,
        cached: series.cached,
        stale: series.stale,
        revalidating: series.revalidating,
        source: series.source,
        lagDays: series.lagDays,
        lastFetchedAt: series.lastFetchedAt,
        seriesKind: series.seriesKind,
        unit: series.unit,
        splitAdjustments: series.splitAdjustments,
        ...("synthetic" in series ? { synthetic: series.synthetic } : {}),
      });
    } catch (err) {
      console.error(`Chart ${ticker} failed:`, (err as Error).message);
      res.status(502).json({ error: "chart data unavailable" });
    }
  });

  /** Read-only preflight: доступность volume-провайдера для внешнего тикера; в БД ничего не пишет. */
  app.get("/api/chart/probe", async (req: Request, res: Response) => {
    const ticker = req.query.ticker;
    if (typeof ticker !== "string" || !isExternalTicker(ticker)) {
      res.status(400).json({ ok: false, error: "unsupported external ticker" });
      return;
    }
    const from = cutoffDate(new Date().toISOString().slice(0, 10), 30);
    try {
      const result = await fetchExternalDaily(ticker, from);
      res.json({
        ok: true, ticker, source: result.source, bars: result.candles.length,
        hasUsableVolume: hasUsableVolume(result.candles),
      });
    } catch (err) {
      res.status(503).json({ ok: false, ticker, error: (err as Error).message });
    }
  });

  /** Дивиденды TQBR (dohod.ru + SQLite-кеш): 200 всегда, 503 — если апстрим упал и кеша нет. */
  app.get("/api/chart/dividends", async (req: Request, res: Response) => {
    const ticker = String(req.query.ticker ?? "");
    if (!isSupportedTicker(ticker)) {
      res.status(400).json({ error: "unsupported ticker", ticker });
      return;
    }
    try {
      const data = await loadDividends(db ?? getDb(), ticker, { refresh: wantsRefresh(req.query.refresh) });
      res.json(data);
    } catch (err) {
      console.error(`Dividends ${ticker} failed:`, (err as Error).message);
      res.status(503).json({ error: "dividends unavailable" });
    }
  });

  /** Кривая RUONIA (ЦБ + SQLite-кеш): 200 со stale-флагом, 503 — если кеша нет и апстрим упал. */
  app.get("/api/ruonia", async (req: Request, res: Response) => {
    const rawFrom = req.query.from;
    if (rawFrom !== undefined && (typeof rawFrom !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(rawFrom))) {
      res.status(400).json({ error: "from must be YYYY-MM-DD" });
      return;
    }
    try {
      const data = await loadRuonia(db ?? getDb(), { from: rawFrom, refresh: wantsRefresh(req.query.refresh) });
      res.json(data);
    } catch (err) {
      console.error("RUONIA failed:", (err as Error).message);
      res.status(503).json({ error: "ruonia unavailable" });
    }
  });

  registerMarketRatiosRoute(app, db);
}
