/**
 * @fileoverview GET /api/market/breadth — ширина рынка РФ (Этап M2). Читает IMOEX
 * и 25 TQBR-бумаг ИСКЛЮЧИТЕЛЬНО из SQLite (readDailyCandles/readFeedMeta) —
 * мгновенный ответ, 0 синхронных HTTP-вызовов. Расчёт идёт по ВСЕМ непустым
 * рядам (свежим и устаревшим — SWR); недостающие/устаревшие догружает
 * ограниченный фоновый прогрев (≤2 параллельных loadChartSeries, пауза 350 мс,
 * кулдаун 5 мин; очередь = IMOEX + корзина). TD-49: ничего не пишет в SQLite.
 */

import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import type { DailyCandle } from "../src/shared/candles-aggregate";
import { MOEX_CROSS_SECTION_UNIVERSE } from "../src/shared/chart-cross-section-universe";
import {
  computeMarketBreadth,
  type MarketBreadthSnapshot,
} from "../src/shared/market-breadth";
import { loadChartSeries, type ChartFeedResult } from "./chart-feed";
import { getDb } from "./db";
import { readDailyCandles, readFeedMeta } from "./chart-store";

export const BREADTH_TTL_MS = 60 * 60 * 1000;
export const BREADTH_BEHIND_TTL_MS = 20 * 60 * 1000;
export const MAX_CONCURRENT_WARM = 2;
export const WARM_STEP_DELAY_MS = 350;
export const WARM_COOLDOWN_MS = 5 * 60 * 1000;
export const BREADTH_TOTAL_TICKERS = MOEX_CROSS_SECTION_UNIVERSE.length;

const IMOEX_TICKER = "IMOEX";

export type BreadthLoader = (
  db: Database.Database,
  ticker: string,
  options: { refresh?: boolean },
) => Promise<ChartFeedResult>;

export interface BreadthLoadOptions {
  refresh?: boolean;
  /** Инъекция для тестов: замена loadChartSeries в фоновом прогреве. */
  loader?: BreadthLoader;
  /** Инъекция для тестов: false отключает автозапуск прогрева. */
  triggerWarmup?: boolean;
  /** Инъекция для тестов: пауза между шагами прогрева (мс). */
  stepDelayMs?: number;
  nowMs?: number;
}

interface BreadthWarmState {
  running: boolean;
  active: number;
  maxActive: number;
  lastStartAt: number;
  promise: Promise<void> | null;
}

const warmState: BreadthWarmState = {
  running: false, active: 0, maxActive: 0, lastStartAt: 0, promise: null,
};

/** Сброс singleton-состояния прогрева между тестами; дожидается in-flight прогрева. */
export async function resetBreadthWarmupForTest(): Promise<void> {
  if (warmState.promise) await warmState.promise;
  warmState.running = false;
  warmState.active = 0;
  warmState.maxActive = 0;
  warmState.lastStartAt = 0;
  warmState.promise = null;
}

/** Тикеры ширины в хранении (`SECID.TQBR`) — публично для макро-паспорта M5. */
export function breadthTickers(): string[] {
  return MOEX_CROSS_SECTION_UNIVERSE.map((entry) => `${entry.secid}.TQBR`);
}

/** Очередь прогрева: ось IMOEX первой, затем корзина (loadedTickers считается только по корзине). */
function warmTickers(): string[] {
  return [IMOEX_TICKER, ...breadthTickers()];
}

function tickerIsFresh(
  meta: { status: string; last_fetched_at: string | null; last_trade_date: string | null },
  maxTradeDate: string | null,
  nowMs: number,
): boolean {
  if (meta.status !== "ok" || meta.last_fetched_at === null) return false;
  const fetchedMs = Date.parse(meta.last_fetched_at);
  if (Number.isNaN(fetchedMs)) return false;
  const behind = meta.last_trade_date !== null && maxTradeDate !== null && meta.last_trade_date < maxTradeDate;
  const ttl = behind ? BREADTH_BEHIND_TTL_MS : BREADTH_TTL_MS;
  return nowMs - fetchedMs <= ttl;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runBreadthWarmup(
  db: Database.Database,
  tickers: string[],
  loader: BreadthLoader,
  stepDelayMs: number,
  loaderOptions: { refresh?: boolean },
): Promise<void> {
  warmState.running = true;
  warmState.maxActive = 0;
  try {
    for (let i = 0; i < tickers.length; i += MAX_CONCURRENT_WARM) {
      const batch = tickers.slice(i, i + MAX_CONCURRENT_WARM);
      warmState.active = batch.length;
      warmState.maxActive = Math.max(warmState.maxActive, batch.length);
      await Promise.all(
        batch.map((ticker) =>
          loader(db, ticker, loaderOptions).catch((err: unknown) =>
            console.warn(`Breadth warm ${ticker} failed:`, (err as Error).message),
          ),
        ),
      );
      warmState.active = 0;
      if (i + MAX_CONCURRENT_WARM < tickers.length) await delay(stepDelayMs);
    }
  } finally {
    warmState.running = false;
  }
}

function maybeStartBreadthWarmup(
  db: Database.Database,
  options: BreadthLoadOptions,
): void {
  if (options.triggerWarmup === false || warmState.running) return;
  const now = Date.now();
  const explicit = options.refresh === true;
  if (!explicit && now - warmState.lastStartAt < WARM_COOLDOWN_MS) return;
  warmState.lastStartAt = now;
  const loader = options.loader ?? loadChartSeries;
  // Явный refresh=true/1 доходит до загрузчика; автоматический прогрев — без форса.
  const loaderOptions = explicit ? { refresh: true } : {};
  warmState.promise = runBreadthWarmup(
    db, warmTickers(), loader, options.stepDelayMs ?? WARM_STEP_DELAY_MS, loaderOptions,
  ).catch((err: unknown) => console.warn("Breadth warmup failed:", (err as Error).message));
  void warmState.promise;
}

/**
 * Snapshot ширины рынка: только чтения SQLite. Расчёт — по ВСЕМ непустым рядам
 * (SWR: устаревший кэш не выбрасывается); warming — есть отсутствующие или
 * устаревшие/behind тикеры; при needsWarm запускается ограниченный фоновый прогрев.
 */
export function loadMarketBreadthSnapshot(
  db: Database.Database,
  options: BreadthLoadOptions = {},
): MarketBreadthSnapshot {
  const nowMs = options.nowMs ?? Date.now();
  const tickers = breadthTickers();
  const stored = new Map<string, DailyCandle[]>();
  let maxTradeDate: string | null = null;
  for (const ticker of tickers) {
    const meta = readFeedMeta(db, ticker);
    const trade = meta?.last_trade_date ?? null;
    if (trade !== null && (maxTradeDate === null || trade > maxTradeDate)) maxTradeDate = trade;
    stored.set(ticker, readDailyCandles(db, ticker));
  }
  stored.set(IMOEX_TICKER, readDailyCandles(db, IMOEX_TICKER));
  const imoexMeta = readFeedMeta(db, IMOEX_TICKER);
  const imoexFresh = imoexMeta !== null && tickerIsFresh(imoexMeta, maxTradeDate, nowMs);
  const constituents: Record<string, DailyCandle[]> = {};
  let loadedTickers = 0;
  let freshTickers = 0;
  for (const ticker of tickers) {
    const meta = readFeedMeta(db, ticker);
    const points = stored.get(ticker) ?? [];
    if (points.length === 0) continue;
    constituents[ticker] = points;
    loadedTickers += 1;
    if (meta !== null && tickerIsFresh(meta, maxTradeDate, nowMs)) freshTickers += 1;
  }
  const core = computeMarketBreadth(stored.get(IMOEX_TICKER) ?? [], constituents, BREADTH_TOTAL_TICKERS);
  const needsWarm = !imoexFresh || freshTickers < BREADTH_TOTAL_TICKERS;
  if (needsWarm) maybeStartBreadthWarmup(db, options);
  return { ...core, loadedTickers, warming: needsWarm };
}

export interface MarketBreadthRouteOptions {
  /** Инъекция для тестов: замена loadChartSeries в фоновом прогреве. */
  loader?: BreadthLoader;
  /** Инъекция для тестов: пауза между шагами прогрева (мс). */
  stepDelayMs?: number;
  /** Инъекция для тестов: false отключает автозапуск прогрева. */
  triggerWarmup?: boolean;
}

export function registerMarketBreadthRoute(
  app: Express,
  db?: Database.Database,
  routeOptions: MarketBreadthRouteOptions = {},
): void {
  app.get("/api/market/breadth", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const refresh = req.query.refresh === "true" || req.query.refresh === "1";
      const snapshot = loadMarketBreadthSnapshot(db ?? getDb(), { refresh, ...routeOptions });
      res.json(snapshot);
    } catch (err) {
      console.error("Market breadth failed:", (err as Error).message);
      res.status(502).json({ error: "market breadth unavailable" });
    }
  });
}
