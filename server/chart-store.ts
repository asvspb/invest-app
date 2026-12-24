/**
 * @fileoverview SQLite-backed chart cache: daily candles per ticker plus feed
 * metadata (last fetch time, last trade date, status). Incremental loading
 * starts from the stored last trade date.
 */

import type Database from "better-sqlite3";
import type { DailyCandle } from "../src/shared/candles-aggregate";

export interface FeedMeta {
  ticker: string;
  source: string;
  last_fetched_at: string;
  last_trade_date: string | null;
  status: string;
  /** Провайдер отдал всю доступную историю — дальше углублять нечего. */
  history_complete: number;
}

export type FeedStatus = "ok" | "error";

interface CandleRow {
  trade_date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

/** All stored daily candles for a ticker, ascending by date. */
export function readDailyCandles(db: Database.Database, ticker: string): DailyCandle[] {
  const rows = db
    .prepare(
      "SELECT trade_date, open, high, low, close, volume FROM chart_candles_daily"
      + " WHERE ticker = ? ORDER BY trade_date",
    )
    .all(ticker) as CandleRow[];
  return rows.map((row) => {
    const candle: DailyCandle = {
      date: row.trade_date,
      open: row.open,
      high: row.high,
      low: row.low,
      close: row.close,
    };
    if (row.volume !== null) candle.volume = row.volume;
    return candle;
  });
}

/** Newest stored trade date for a ticker (null when the feed is empty). */
export function readLastTradeDate(db: Database.Database, ticker: string): string | null {
  const row = db
    .prepare("SELECT MAX(trade_date) AS last FROM chart_candles_daily WHERE ticker = ?")
    .get(ticker) as { last: string | null } | undefined;
  return row?.last ?? null;
}

/** Oldest stored trade date for a ticker (null when the feed is empty). */
export function readFirstTradeDate(db: Database.Database, ticker: string): string | null {
  const row = db
    .prepare("SELECT MIN(trade_date) AS first FROM chart_candles_daily WHERE ticker = ?")
    .get(ticker) as { first: string | null } | undefined;
  return row?.first ?? null;
}

export function readFeedMeta(db: Database.Database, ticker: string): FeedMeta | null {
  const row = db
    .prepare(
      "SELECT ticker, source, last_fetched_at, last_trade_date, status, history_complete"
      + " FROM chart_feed_meta WHERE ticker = ?",
    )
    .get(ticker) as FeedMeta | undefined;
  return row ?? null;
}

/**
 * Upsert a batch of candles. An empty batch is never written (a failed fetch
 * must not erase the cache); the transaction is atomic.
 */
export function writeDailyCandles(
  db: Database.Database,
  ticker: string,
  source: string,
  candles: DailyCandle[],
): number {
  if (candles.length === 0) return 0;
  // Гард объёма: входящий NULL/<=0 не затирает существующий volume > 0 и его source;
  // входящий volume > 0 лечит дыры и переводит source на нового провайдера.
  const insert = db.prepare(
    "INSERT INTO chart_candles_daily"
    + " (ticker, source, trade_date, open, high, low, close, volume)"
    + " VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    + " ON CONFLICT(ticker, trade_date) DO UPDATE SET"
    + " open = excluded.open, high = excluded.high, low = excluded.low, close = excluded.close,"
    + " volume = CASE WHEN (excluded.volume IS NULL OR excluded.volume <= 0)"
    + " AND chart_candles_daily.volume IS NOT NULL AND chart_candles_daily.volume > 0"
    + " THEN chart_candles_daily.volume ELSE excluded.volume END,"
    + " source = CASE WHEN (excluded.volume IS NULL OR excluded.volume <= 0)"
    + " AND chart_candles_daily.volume IS NOT NULL AND chart_candles_daily.volume > 0"
    + " THEN chart_candles_daily.source ELSE excluded.source END",
  );
  const write = db.transaction((rows: DailyCandle[]) => {
    for (const row of rows) {
      insert.run(
        ticker,
        source,
        row.date,
        row.open,
        row.high,
        row.low,
        row.close,
        row.volume === undefined ? null : row.volume,
      );
    }
  });
  write(candles);
  return candles.length;
}

export function writeFeedMeta(
  db: Database.Database,
  ticker: string,
  source: string,
  lastTradeDate: string | null,
  status: FeedStatus,
  fetchedAt: string = new Date().toISOString(),
  historyComplete: boolean = false,
): void {
  db.prepare(
    "INSERT OR REPLACE INTO chart_feed_meta"
    + " (ticker, source, last_fetched_at, last_trade_date, status, history_complete)"
    + " VALUES (?, ?, ?, ?, ?, ?)",
  ).run(ticker, source, fetchedAt, lastTradeDate, status, historyComplete ? 1 : 0);
}
