/**
 * @fileoverview Слияние «живого» бара с дневным рядом графика: обновление
 * последнего бара (или добавление нового) без пересборки всей серии.
 * Чистая функция — одинаково работает на клиенте и в тестах.
 */

import { bucketKey, type ChartTimeframe } from "./candles-aggregate";

export interface LiveQuote {
  ticker: string;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface MergeResult {
  /** Ряд после слияния (новая ссылка, если бар изменился). */
  candles: Array<{ date: string; open: number; high: number; low: number; close: number; volume?: number }>;
  /** true — ряд изменился и его нужно передать в серию. */
  changed: boolean;
}

/**
 * Сливает живой бар в ряд. null — бар неприменим (устарел относительно
 * последнего бара или ряд пуст): вызывающий обязан пропустить update().
 */
export function mergeLiveBar(
  candles: Array<{ date: string; open: number; high: number; low: number; close: number; volume?: number }>,
  quote: LiveQuote,
  tf: ChartTimeframe,
): MergeResult | null {
  const last = candles.at(-1);
  if (!last) return null;
  // LWC не принимает обновление данных старше последнего бара.
  if (quote.date < last.date) return null;

  if (tf === "D") {
    if (quote.date === last.date) {
      const merged = {
        ...last,
        high: Math.max(last.high, quote.high),
        low: Math.min(last.low, quote.low),
        close: quote.close,
        ...(quote.volume !== undefined ? { volume: quote.volume } : {}),
      };
      return { candles: [...candles.slice(0, -1), merged], changed: true };
    }
    const bar = {
      date: quote.date,
      open: quote.open,
      high: quote.high,
      low: quote.low,
      close: quote.close,
      ...(quote.volume !== undefined ? { volume: quote.volume } : {}),
    };
    return { candles: [...candles, bar], changed: true };
  }

  const bucket = bucketKey(quote.date, tf);
  if (!bucket) return null;
  if (bucket === last.date) {
    const merged = {
      ...last,
      high: Math.max(last.high, quote.high),
      low: Math.min(last.low, quote.low),
      close: quote.close,
      ...(quote.volume !== undefined ? { volume: quote.volume } : {}),
    };
    return { candles: [...candles.slice(0, -1), merged], changed: true };
  }
  if (bucket > last.date) {
    const bar = {
      date: bucket,
      open: quote.open,
      high: quote.high,
      low: quote.low,
      close: quote.close,
      ...(quote.volume !== undefined ? { volume: quote.volume } : {}),
    };
    return { candles: [...candles, bar], changed: true };
  }
  return null;
}
