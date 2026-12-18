/**
 * @fileoverview REST: implied money-market rate из КБД ЦБ (тикеры RU01Y…RU10Y
 * в chart_candles_daily). GET /api/money-market/implied — последние доходности
 * по горизонтам + рассчитанная implied-ставка (чистая функция shared).
 */

import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import { getDb } from "./db";
import { readDailyCandles } from "./chart-store";
import {
  computeImpliedMoneyRatesWithDelta,
  pickWeekBasePoint,
  type DailyYieldPoint,
  type MoneyMarketPayload,
} from "../src/shared/implied-money-rate";

/** Горизонт (лет) → тикер КБД в хранилище. */
const TENOR_TICKERS: ReadonlyArray<{ tenorYears: number; ticker: string }> = [
  { tenorYears: 1, ticker: "RU01Y" },
  { tenorYears: 2, ticker: "RU02Y" },
  { tenorYears: 3, ticker: "RU03Y" },
  { tenorYears: 5, ticker: "RU05Y" },
  { tenorYears: 10, ticker: "RU10Y" },
];

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Последние доходности КБД по горизонтам + недельная динамика из истории БД. */
export function readMoneyMarket(db: Database.Database): MoneyMarketPayload {
  const currentByTenor: Record<number, DailyYieldPoint | null> = {};
  const prevByTenor: Record<number, DailyYieldPoint | null> = {};
  let asOf: string | null = null;
  let prevAsOf: string | null = null;
  for (const { tenorYears, ticker } of TENOR_TICKERS) {
    const points: DailyYieldPoint[] = readDailyCandles(db, ticker)
      .filter((c) => ISO_DATE_RE.test(c.date) && Number.isFinite(c.close))
      .map((c) => ({ date: c.date, ytm: c.close }));
    const last = points[points.length - 1];
    if (!last) {
      currentByTenor[tenorYears] = null;
      prevByTenor[tenorYears] = null;
      continue;
    }
    currentByTenor[tenorYears] = last;
    if (asOf === null || last.date > asOf) asOf = last.date;
    const base = pickWeekBasePoint(points, last.date);
    prevByTenor[tenorYears] = base;
    if (base && (prevAsOf === null || base.date > prevAsOf)) prevAsOf = base.date;
  }
  if (asOf === null) return { asOf: null, prevAsOf: null, items: [] };
  return { asOf, prevAsOf, items: computeImpliedMoneyRatesWithDelta(currentByTenor, prevByTenor) };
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
