/**
 * @fileoverview Фоновое углубление истории «Графика» (spec-deep-history-backfill):
 * TQBR-акции — moex_iss с 2007-01-01, внешние — Stooq (Yahoo fallback).
 * По образцу chart-zcyc-deepen: stateless, прогресс по MIN(trade_date),
 * БД пишется только «влево» (§4.1 — существующие бары не переписываются).
 */

import type Database from "better-sqlite3";
import { fetchMoexDaily } from "./chart-moex";
import { fetchExternalByProvider, isExternalTicker } from "./external-candles";
import { readFeedMeta, readFirstTradeDate, writeFeedMeta } from "./chart-store";
import { writeDailyCandles } from "./chart-store";
import type { DailyCandle } from "../src/shared/candles-aggregate";

/** Целевая глубина TQBR (решение владельца В-1 — фиксированная дата). */
export const TQBR_DEEPEN_START = "2007-01-01";
/** Канонический источник TQBR для углубления — один на тикер (§4.2). */
export const DEEPEN_MOEX_SOURCE = "moex_iss";
/** Внешние углубляет Stooq (полная дневная история), fallback — Yahoo. */
const DEEPEN_EXTERNAL_SOURCE = "stooq";

interface DeepenFetcherResult {
  candles: DailyCandle[];
  source: string;
}

type DeepenFetcher = (ticker: string, from: string) => Promise<DeepenFetcherResult>;

export interface DeepenOptions {
  /** Лимит тикеров за один проход — не душить провайдеров. */
  maxTickers?: number;
  /** Инъекция для тестов; по умолчанию — реальные moex_iss / stooq. */
  fetchMoex?: DeepenFetcher;
  fetchExternal?: DeepenFetcher;
}

const defaultFetchMoex: DeepenFetcher = async (ticker, from) => ({
  candles: await fetchMoexDaily(ticker, from),
  source: DEEPEN_MOEX_SOURCE,
});

const defaultFetchExternal: DeepenFetcher = async (ticker, from) => {
  try {
    return await fetchExternalByProvider(ticker, from, DEEPEN_EXTERNAL_SOURCE);
  } catch (error) {
    // Stooq недоступен — Yahoo умеет отдавать полную историю при from=null.
    console.warn(`Chart deepen ${ticker}: stooq failed (${(error as Error).message}), trying yahoo`);
    return await fetchExternalByProvider(ticker, null, "yahoo");
  }
};

/**
 * Тикеры, подлежащие углублению: TQBR-акции (moex_iss) и внешние.
 * Индексы MOEX углубляет deepStart фида, КБД — chart-zcyc-deepen, их здесь нет.
 */
export function deepeningTargets(db: Database.Database): { ticker: string; source: string }[] {
  const rows = db
    .prepare("SELECT DISTINCT ticker, source FROM chart_candles_daily ORDER BY ticker")
    .all() as { ticker: string; source: string }[];
  return rows.filter((row) =>
    (row.source === DEEPEN_MOEX_SOURCE && row.ticker.endsWith(".TQBR"))
    || isExternalTicker(row.ticker),
  );
}

/** Один тикер: тянем полную историю с целевой даты, пишем только старее минимума. */
async function deepenTicker(
  db: Database.Database,
  ticker: string,
  storedSource: string,
  fetchMoex: DeepenFetcher,
  fetchExternal: DeepenFetcher,
): Promise<number> {
  const first = readFirstTradeDate(db, ticker);
  if (!first) return 0; // E1: первичную загрузку делает фид, deepen подключается после
  const from = isExternalTicker(ticker) ? first : TQBR_DEEPEN_START;
  const fetcher = isExternalTicker(ticker) ? fetchExternal : fetchMoex;
  const result = await fetcher(ticker, from);
  // E2: пустой ответ — не трогаем ничего и НЕ помечаем полноту (лимит источника
  // мог быть временным); следующий проход повторит.
  if (result.candles.length === 0) return 0;
  // §4.1: пишем только бары строго старее текущего минимума — чужие дни
  // (другой source/шкала) не переписываются, existing — истина.
  const fresh = result.candles.filter((candle) => candle.date < first);
  let written = 0;
  if (fresh.length > 0) written = writeDailyCandles(db, ticker, result.source, fresh);
  if (fresh.length === 0) {
    // Левее цели нечего: история с целевой даты уже полная (E4 — stateless).
    const meta = readFeedMeta(db, ticker);
    writeFeedMeta(db, ticker, meta?.source ?? storedSource, meta?.last_trade_date ?? first,
      "ok", meta?.last_fetched_at ?? new Date().toISOString(), true);
  }
  return written;
}

/**
 * Один проход углубления: до `maxTickers` тикеров из `deepeningTargets`,
 * пропуск уже помеченных полными. Ошибка одного тикера не роняет проход (К5).
 */
export async function deepenChartHistory(
  db: Database.Database,
  options: DeepenOptions = {},
): Promise<number> {
  const maxTickers = options.maxTickers ?? 3;
  const fetchMoex = options.fetchMoex ?? defaultFetchMoex;
  const fetchExternal = options.fetchExternal ?? defaultFetchExternal;
  let written = 0;
  let processed = 0;
  for (const { ticker, source } of deepeningTargets(db)) {
    if (processed >= maxTickers) break;
    if (readFeedMeta(db, ticker)?.history_complete === 1) continue;
    processed += 1;
    try {
      written += await deepenTicker(db, ticker, source, fetchMoex, fetchExternal);
    } catch (error) {
      console.warn(`Chart deepen ${ticker}:`, (error as Error).message);
    }
  }
  return written;
}
