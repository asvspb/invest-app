/**
 * @fileoverview REST: implied money-market rate из КБД ЦБ (тикеры RU01Y…RU10Y
 * в chart_candles_daily). GET /api/money-market/implied — последние доходности
 * по горизонтам + рассчитанная implied-ставка (чистая функция shared).
 */

import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import { getDb } from "./db";
import { readDailyCandles } from "./chart-store";
import { computeImpliedMoneyRates, type MoneyMarketPayload } from "../src/shared/implied-money-rate";

/** Горизонт (лет) → тикер КБД в хранилище. */
const TENOR_TICKERS: ReadonlyArray<{ tenorYears: number; ticker: string }> = [
  { tenorYears: 1, ticker: "RU01Y" },
  { tenorYears: 2, ticker: "RU02Y" },
  { tenorYears: 3, ticker: "RU03Y" },
  { tenorYears: 5, ticker: "RU05Y" },
  { tenorYears: 10, ticker: "RU10Y" },
];

/** Последние доходности КБД по горизонтам из кеша БД. */
export function readMoneyMarket(db: Database.Database): MoneyMarketPayload {
  const ytmByTenor: Record<number, number | null> = {};
  let asOf: string | null = null;
  for (const { tenorYears, ticker } of TENOR_TICKERS) {
    const candles = readDailyCandles(db, ticker);
    const last = candles[candles.length - 1];
    if (!last) {
      ytmByTenor[tenorYears] = null;
      continue;
    }
    ytmByTenor[tenorYears] = last.close;
    if (asOf === null || last.date > asOf) asOf = last.date;
  }
  return { asOf, items: computeImpliedMoneyRates(ytmByTenor) };
}

export function registerMoneyMarketRoutes(app: Express, db?: Database.Database): void {
  app.get("/api/money-market/implied", (_req: Request, res: Response) => {
    try {
      res.json(readMoneyMarket(db ?? getDb()));
    } catch (err) {
      console.error("Money market implied failed:", (err as Error).message);
      res.status(503).json({ error: "implied rate unavailable" });
    }
  });
}
