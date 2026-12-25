/**
 * @fileoverview GET /api/market/macro-regime-series — исторический дневной ряд
 * макро-режима (Этап M4). Читает IMOEX, KEYRATE, RU02Y, RU10Y, RUSFAR, cb.f,
 * USDRUB.CBR и 25 бумаг MOEX_CROSS_SECTION_UNIVERSE ИСКЛЮЧИТЕЛЬНО из SQLite
 * (readDailyCandles) — 0 синхронных HTTP-вызовов, мгновенный ответ.
 * TD-49: ничего не пишет в chart_candles_daily / chart_feed_meta.
 */

import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import type { DailyCandle } from "../src/shared/candles-aggregate";
import { MOEX_CROSS_SECTION_UNIVERSE } from "../src/shared/chart-cross-section-universe";
import { computeMarketBreadth } from "../src/shared/market-breadth";
import {
  computeMacroRegimeSeries,
  SURVIVORSHIP_BIAS_NOTE,
  type MacroRegimeSeriesResponse,
} from "../src/shared/macro-regime-series";
import { getDb } from "./db";
import { readDailyCandles } from "./chart-store";

const IMOEX_TICKER = "IMOEX";

/**
 * Ряд макро-режима: только чтение SQLite. Ось — ПОЛНАЯ история торговых дат IMOEX;
 * ширина рынка считается по непустым корзинным рядам (SWR), loadedTickers —
 * бумаги с данными. breadthCollapse виден только в пределах 252-точечной истории
 * ширины рынка (computeMarketBreadth отдаёт history[-252:]); на более ранних датах
 * оси флаг = false. Rolling 252d-окно brentRubShock на полной оси набирается
 * корректно (lookup строго-предшествующий, бинарный поиск O(log n)).
 */
export function loadMacroRegimeSeries(db: Database.Database): MacroRegimeSeriesResponse {
  const constituents: Record<string, DailyCandle[]> = {};
  let breadthLoadedTickers = 0;
  for (const entry of MOEX_CROSS_SECTION_UNIVERSE) {
    const ticker = `${entry.secid}.TQBR`;
    const points = readDailyCandles(db, ticker);
    if (points.length === 0) continue;
    constituents[ticker] = points;
    breadthLoadedTickers += 1;
  }
  const imoex = readDailyCandles(db, IMOEX_TICKER);
  const breadth = computeMarketBreadth(imoex, constituents, MOEX_CROSS_SECTION_UNIVERSE.length);
  const points = computeMacroRegimeSeries({
    imoex,
    keyRate: readDailyCandles(db, "KEYRATE"),
    ru02y: readDailyCandles(db, "RU02Y"),
    ru10y: readDailyCandles(db, "RU10Y"),
    rusfar: readDailyCandles(db, "RUSFAR"),
    brent: readDailyCandles(db, "cb.f"),
    usdrub: readDailyCandles(db, "USDRUB.CBR"),
    breadth: breadth.history,
  });
  return {
    asOf: points.at(-1)?.date ?? new Date().toISOString().slice(0, 10),
    points,
    breadthLoadedTickers,
    totalBreadthTickers: MOEX_CROSS_SECTION_UNIVERSE.length,
    survivorshipBiasNote: SURVIVORSHIP_BIAS_NOTE,
  };
}

export function registerMarketMacroRegimeRoute(app: Express, db?: Database.Database): void {
  app.get("/api/market/macro-regime-series", (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      res.json(loadMacroRegimeSeries(db ?? getDb()));
    } catch (err) {
      console.error("Macro regime series failed:", (err as Error).message);
      res.status(502).json({ error: "macro regime series unavailable" });
    }
  });
}
