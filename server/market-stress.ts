/**
 * @fileoverview GET /api/market/stress — «Радар системного стресса» (Этап 2, Контур A).
 * Переиспользует loadMarketRatiosSnapshot (освежает все 9 ног в SQLite), затем читает
 * хвосты RU02Y/RU10Y/KEYRATE/RUSFAR через readDailyCandles — 0 лишних сетевых
 * запросов и 0 записей SYN:% в БД (TD-49).
 */

import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import type { DailyCandle } from "../src/shared/candles-aggregate";
import {
  computeSyntheticDailySeries,
  getSyntheticSpec,
} from "../src/shared/synthetic-series";
import {
  assembleSystemicStress,
  delta20dClose,
  evaluateExportFiscalAxis,
  evaluateFlightToSafetyAxis,
  evaluateKsPolicyAxis,
  evaluateMoneyLiquidityAxis,
  evaluateZcycCurveAxis,
  medianLast,
  type MarketStressSnapshot,
  type StressAxis,
} from "../src/shared/systemic-stress";
import { loadMarketRatiosSnapshot, type MarketRatiosSnapshot } from "./chart-synthetic";
import { getDb } from "./db";
import { readDailyCandles } from "./chart-store";

const TAIL_POINTS = 25;
const LIQ_SPREAD_TICKER = "SYN:LIQ_SPREAD";
const TICKER_RU02Y = "RU02Y";
const TICKER_RU10Y = "RU10Y";
const TICKER_KEYRATE = "KEYRATE";
const TICKER_RUSFAR = "RUSFAR";
const TICKER_KS_EXPECT = "SYN:KS_EXPECT_1Y";
const TICKER_SLOPE = "SYN:ZCYC_10Y2Y";
const TICKER_BRENT_RUB = "SYN:BRENT_RUB";
const TICKER_XAU_BRENT = "SYN:XAU_BRENT";
const TICKER_IMOEX_GOLD = "SYN:IMOEX_GOLD";

function tailCandles(db: Database.Database, ticker: string): DailyCandle[] {
  return readDailyCandles(db, ticker).slice(-TAIL_POINTS);
}

function lastClose(points: DailyCandle[]): number | null {
  return points.at(-1)?.close ?? null;
}

function maxOf(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

function buildStressAxes(db: Database.Database, ratios: MarketRatiosSnapshot): StressAxis[] {
  const by = new Map(ratios.items.map((i) => [i.ticker, i]));
  const value = (ticker: string): number | null => by.get(ticker)?.value ?? null;
  const percentile = (ticker: string): number | null => by.get(ticker)?.percentile ?? null;
  const ru02 = tailCandles(db, TICKER_RU02Y);
  const ru10 = tailCandles(db, TICKER_RU10Y);
  const keyRate = tailCandles(db, TICKER_KEYRATE);
  const rusfar = tailCandles(db, TICKER_RUSFAR);
  const liqSpec = getSyntheticSpec(LIQ_SPREAD_TICKER);
  const liqSeries = liqSpec
    ? computeSyntheticDailySeries(liqSpec, { RUSFAR: rusfar, KEYRATE: keyRate })
    : [];
  const liqMedian = medianLast(liqSeries.map((p) => p.close));

  return [
    evaluateZcycCurveAxis({
      ru02yPct: lastClose(ru02),
      ru10yPct: lastClose(ru10),
      slope10y2yPp: value(TICKER_SLOPE),
      delta20dMaxPp: maxOf(delta20dClose(ru02), delta20dClose(ru10)),
    }),
    evaluateKsPolicyAxis({
      ksExpect1yPp: value(TICKER_KS_EXPECT),
      keyRatePct: lastClose(keyRate),
      deltaKeyRate20dPp: delta20dClose(keyRate),
      deltaRu10y20dPp: delta20dClose(ru10),
    }),
    evaluateMoneyLiquidityAxis(liqMedian),
    evaluateExportFiscalAxis(percentile(TICKER_BRENT_RUB)),
    evaluateFlightToSafetyAxis(percentile(TICKER_XAU_BRENT), percentile(TICKER_IMOEX_GOLD)),
  ];
}

/**
 * Snapshot радара: сначала loadMarketRatiosSnapshot (обновляет все 9 ног),
 * затем только локальные чтения SQLite. Отказ одной оси → "na", не падение.
 */
export async function loadSystemicStressSnapshot(
  db: Database.Database,
  options: { refresh?: boolean } = {},
): Promise<MarketStressSnapshot> {
  const ratios = await loadMarketRatiosSnapshot(db, { refresh: options.refresh });
  return assembleSystemicStress(ratios.asOf, buildStressAxes(db, ratios));
}

export function registerMarketStressRoute(app: Express, db?: Database.Database): void {
  app.get("/api/market/stress", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const snapshot = await loadSystemicStressSnapshot(db ?? getDb(), {
        refresh: req.query.refresh === "true",
      });
      res.json(snapshot);
    } catch (err) {
      console.error("Market stress failed:", (err as Error).message);
      res.status(502).json({ error: "market stress unavailable" });
    }
  });
}
