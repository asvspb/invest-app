/**
 * @fileoverview GET /api/quotes — живой бар (последняя котировка) по списку
 * тикеров. Отвечает из RAM-кеша планировщика; при холодном кеше — последним
 * баром из SQLite. Внешних запросов не делает.
 */

import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import { allCachedQuotes, cachedQuote, markActive } from "./quote-scheduler";
import { readDailyCandles } from "./chart-store";
import { isSupportedTicker } from "./chart-feed";
import type { QuoteBar } from "./quote-providers";

export interface QuotesResponse {
  quotes: Record<string, QuoteBar>;
}

/** Лимит тикеров в одном запросе. */
const MAX_TICKERS = 40;

/** Разбор списка тикеров: только поддерживаемые, без дублей. */
export function parseTickerList(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const ticker = part.trim();
    if (!ticker || out.includes(ticker)) continue;
    if (!isSupportedTicker(ticker)) continue;
    out.push(ticker);
  }
  return out.slice(0, MAX_TICKERS);
}

/** Бар из SQLite (холодный кеш): последняя строка по тикеру. */
export function lastBarFromDb(db: Database.Database, ticker: string): QuoteBar | null {
  const candles = readDailyCandles(db, ticker);
  const last = candles.at(-1);
  if (!last) return null;
  return {
    ticker,
    date: last.date,
    open: last.open,
    high: last.high,
    low: last.low,
    close: last.close,
    ...(last.volume !== undefined ? { volume: last.volume } : {}),
    source: "sqlite",
    lane: "daily",
    updatedAt: new Date().toISOString(),
    stale: true,
  };
}

export function registerQuoteRoutes(app: Express, db?: Database.Database): void {
  app.get("/api/quotes", (req: Request, res: Response) => {
    const tickers = parseTickerList(req.query.tickers);
    if (tickers.length === 0) {
      res.status(400).json({ error: "no valid tickers" });
      return;
    }
    const priority = req.query.priority === "1";
    const now = new Date();
    const quotes: Record<string, QuoteBar> = {};
    for (const ticker of tickers) {
      if (priority) markActive(ticker, now);
      const cached = cachedQuote(ticker);
      if (cached) {
        quotes[ticker] = cached;
        continue;
      }
      const fallback = db ? lastBarFromDb(db, ticker) : null;
      if (fallback) quotes[ticker] = fallback;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({ quotes } satisfies QuotesResponse);
  });
}

/** Все бары из RAM-кеша (для диагностики). */
export function quoteCacheSnapshot(): Record<string, QuoteBar> {
  return allCachedQuotes();
}
