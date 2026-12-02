/**
 * @fileoverview Chart indicators — pure functions (no DOM): SMA by close, index relative strength.
 */

export interface Candle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface IndicatorPoint {
  date: string;
  value: number | null;
}

const PERCENT = 100;

/** Simple moving average of close; first period-1 points are null. */
export function sma(candles: Candle[], period: number): IndicatorPoint[] {
  if (period <= 0) return candles.map((c) => ({ date: c.date, value: null }));
  const result: IndicatorPoint[] = [];
  let sum = 0;
  for (let i = 0; i < candles.length; i += 1) {
    const candle = candles[i];
    if (!candle) continue;
    sum += candle.close;
    if (i >= period) {
      const dropped = candles[i - period];
      if (dropped) sum -= dropped.close;
    }
    result.push({ date: candle.date, value: i >= period - 1 ? sum / period : null });
  }
  return result;
}

export interface RsPoint {
  date: string;
  value: number;
}

/** RS = 100 × (A_t/A_0) / (B_t/B_0), aligned by common dates, base = first common date. */
export function relativeStrength(a: Candle[], b: Candle[]): RsPoint[] {
  const bByDate = new Map(b.map((point) => [point.date, point.close]));
  const pairs: Array<{ date: string; a: number; b: number }> = [];
  for (const candle of a) {
    const other = bByDate.get(candle.date);
    if (other !== undefined) pairs.push({ date: candle.date, a: candle.close, b: other });
  }
  const base = pairs[0];
  if (!base || base.a === 0 || base.b === 0) return [];
  return pairs.map((pair) => ({
    date: pair.date,
    value: (PERCENT * (pair.a / base.a)) / (pair.b / base.b),
  }));
}
