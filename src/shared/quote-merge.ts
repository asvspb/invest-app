/**
 * @fileoverview Слияние «живого» бара с дневным рядом графика: обновление
 * последнего бара (или добавление нового) без пересборки всей серии.
 * Чистая функция — одинаково работает на клиенте и в тестах.
 */

import { bucketKey, type ChartTimeframe } from "./candles-aggregate";
import type { Candle } from "./indicators";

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
      // Объём не перезаписываем: в истории он от внешнего дневного источника
      // (тингo/финам), в живом баре — от биржи (Binance/MOEX). Это разные
      // площадки, и подмена одного другим ломает шкалу ряда.
      const merged = {
        ...last,
        high: Math.max(last.high, quote.high),
        low: Math.min(last.low, quote.low),
        close: quote.close,
      };
      return { candles: [...candles.slice(0, -1), merged], changed: true };
    }
    const bar = {
      date: quote.date,
      open: quote.open,
      high: quote.high,
      low: quote.low,
      close: quote.close,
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
    };
    return { candles: [...candles, bar], changed: true };
  }
  return null;
}

// shortcut: ряд мутируется по месту — setData() сбрасывал бы масштаб и позицию → docs/tech-debt.md (TD-50)
/**
 * Влить живой бар в ряд по месту: идентичность массива сохраняется, иначе
 * render() увидит «новые данные» и вызовет setData() — это сбрасывает
 * масштаб и позицию прокрутки графика.
 *
 * Возвращает слитый бар (его high/low шире исходного) или null — тогда бар
 * неприменим (устарел относительно последнего бара, ряд пуст, бакет не
 * совпал) и вызывающий обязан пропустить обновление серии.
 */
export function applyLiveBarInPlace(
  candles: Candle[],
  quote: LiveQuote,
  tf: ChartTimeframe,
): Candle | null {
  const merged = mergeLiveBar(candles, quote, tf);
  if (!merged) return null;
  const last = merged.candles.at(-1);
  if (!last) return null;
  if (merged.candles.length > candles.length) {
    candles.push(last);
    return last;
  }
  Object.assign(candles[candles.length - 1]!, last);
  return last;
}
