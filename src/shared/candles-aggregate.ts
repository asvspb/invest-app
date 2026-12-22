/**
 * @fileoverview Pure daily→(D|W|M|Y) candle aggregation (plan-charts-v2 §2, Этап 1).
 * No DOM, no I/O — the same function serves the server route and the client.
 */

export interface DailyCandle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export type ChartTimeframe = "D" | "W" | "M" | "Y";

export const CHART_TIMEFRAMES: readonly ChartTimeframe[] = ["D", "W", "M", "Y"];

/**
 * Вид ряда: «ohlc» — свечи, «line» — линия (доходности, курсы: одно значение на дату).
 */
export type ChartSeriesKind = "ohlc" | "line";

/** Единица значения: "" — без единиц, "%" — проценты годовых, "п.п." — пункты, "г" — граммы. */
export type ChartUnit = "" | "%" | "п.п." | "г";

const MS_PER_DAY = 86_400_000;

function toUtc(date: string): Date | null {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Bucket key: D → the date itself, W → ISO Monday, M → YYYY-MM-01, Y → YYYY-01-01. */
export function bucketKey(date: string, tf: ChartTimeframe): string | null {
  const parsed = toUtc(date);
  if (!parsed) return null;
  if (tf === "D") return date;
  if (tf === "M") return `${date.slice(0, 7)}-01`;
  if (tf === "Y") return `${date.slice(0, 4)}-01-01`;
  // ISO week: Monday of the week that contains the date.
  const dayOfWeek = parsed.getUTCDay(); // 0 = Sunday
  const offset = (dayOfWeek + 6) % 7; // days since Monday
  return isoDate(new Date(parsed.getTime() - offset * MS_PER_DAY));
}

function mergeGroup(candles: DailyCandle[]): DailyCandle {
  const first = candles[0];
  const last = candles[candles.length - 1];
  let high = -Infinity;
  let low = Infinity;
  let volumeSum = 0;
  let hasVolume = false;
  for (const candle of candles) {
    if (candle.high > high) high = candle.high;
    if (candle.low < low) low = candle.low;
    if (candle.volume !== undefined) {
      hasVolume = true;
      volumeSum += candle.volume;
    }
  }
  const merged: DailyCandle = {
    date: first ? first.date : "",
    open: first ? first.open : 0,
    high: high === -Infinity ? 0 : high,
    low: low === Infinity ? 0 : low,
    close: last ? last.close : 0,
  };
  if (hasVolume) merged.volume = volumeSum;
  return merged;
}

/**
 * Aggregate a daily series into the requested timeframe.
 * Input is sorted by date ascending; "W" buckets are keyed by their Monday,
 * the resulting bar is dated by that key.
 */
export function aggregateDailyCandles(
  daily: DailyCandle[],
  tf: ChartTimeframe,
): DailyCandle[] {
  const sorted = [...daily].sort((a, b) => a.date.localeCompare(b.date));
  if (tf === "D") return sorted;
  const groups = new Map<string, DailyCandle[]>();
  for (const candle of sorted) {
    const key = bucketKey(candle.date, tf);
    if (!key) continue;
    const bucket = groups.get(key);
    if (bucket) bucket.push(candle);
    else groups.set(key, [candle]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, candles]) => {
      const merged = mergeGroup(candles);
      merged.date = key;
      return merged;
    });
}
