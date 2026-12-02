/**
 * @fileoverview Daily OHLC chart data for IMOEX/RGBI via MOEX ISS (paginated, 1h cache).
 */

import type { Express, Request, Response } from "express";
import { fetchWithTimeout, isRecord } from "./http";

interface CandlePoint {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

const ISS_HISTORY = "http://iss.moex.com/iss/history/engines/stock/markets/index/securities";
const CHART_TICKERS = ["IMOEX", "RGBI"] as const;
type ChartTicker = (typeof CHART_TICKERS)[number];
const PAGE_SIZE = 100;
const DEFAULT_DAYS = 550;
const MIN_DAYS = 30;
const MAX_DAYS = 2000;
const TTL_MS = 60 * 60 * 1000;

const cache = new Map<string, { points: CandlePoint[]; ts: number }>();

const isTicker = (value: unknown): value is ChartTicker =>
  typeof value === "string" && (CHART_TICKERS as readonly string[]).includes(value);

function parsePage(raw: unknown): CandlePoint[] {
  if (!isRecord(raw) || !isRecord(raw.history)) return [];
  const { columns, data } = raw.history;
  if (!Array.isArray(columns) || !Array.isArray(data)) return [];
  const idx = {
    date: columns.indexOf("TRADEDATE"),
    open: columns.indexOf("OPEN"),
    high: columns.indexOf("HIGH"),
    low: columns.indexOf("LOW"),
    close: columns.indexOf("CLOSE"),
  };
  if (Object.values(idx).some((i) => i < 0)) return [];

  const points: CandlePoint[] = [];
  for (const row of data) {
    if (!Array.isArray(row)) continue;
    const date = row[idx.date];
    const open = row[idx.open];
    const high = row[idx.high];
    const low = row[idx.low];
    const close = row[idx.close];
    if (
      typeof date === "string"
      && typeof open === "number" && typeof high === "number"
      && typeof low === "number" && typeof close === "number"
    ) {
      points.push({ date, open, high, low, close });
    }
  }
  return points;
}

async function loadSeries(ticker: ChartTicker, days: number): Promise<CandlePoint[]> {
  const cacheKey = `${ticker}:${days}`;
  const till = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
  const from = new Date(Date.now() - days * 86_400_000).toLocaleDateString("sv-SE", {
    timeZone: "Europe/Moscow",
  });
  const points: CandlePoint[] = [];
  for (let start = 0; ; start += PAGE_SIZE) {
    const url =
      `${ISS_HISTORY}/${ticker}.json?from=${from}&till=${till}`
      + `&history.columns=TRADEDATE,OPEN,HIGH,LOW,CLOSE&iss.meta=off&start=${start}`;
    const resp = await fetchWithTimeout(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const page = parsePage(await resp.json());
    points.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  cache.set(cacheKey, { points, ts: Date.now() });
  return points;
}

export function registerChartRoutes(app: Express): void {
  app.get("/api/chart", async (req: Request, res: Response) => {
    const ticker = req.query.ticker ?? "IMOEX";
    if (!isTicker(ticker)) {
      res.status(400).json({ error: `ticker must be one of: ${CHART_TICKERS.join(", ")}` });
      return;
    }
    const rawDays = Number(req.query.days ?? DEFAULT_DAYS);
    const days = Number.isFinite(rawDays)
      ? Math.min(MAX_DAYS, Math.max(MIN_DAYS, Math.round(rawDays)))
      : DEFAULT_DAYS;

    // days is part of the key: a short smoke request must not poison the 550-day cache.
    const cacheKey = `${ticker}:${days}`;
    const cached = cache.get(cacheKey);
    const fresh = cached !== undefined && Date.now() - cached.ts < TTL_MS;
    try {
      if (req.query.refresh === "true" || !fresh) {
        const points = await loadSeries(ticker, days);
        res.json({ ticker, points, cached: false });
        return;
      }
      res.json({ ticker, points: cached.points, cached: true });
    } catch (err) {
      console.error(`Chart ${ticker} failed:`, (err as Error).message);
      if (cached) {
        res.json({ ticker, points: cached.points, cached: true, stale: true });
      } else {
        res.status(502).json({ error: "chart data unavailable" });
      }
    }
  });
}
