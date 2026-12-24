/**
 * @fileoverview Чистые парсеры внешних провайдеров: Stooq CSV, Yahoo v8
 * и окна периода Yahoo. Без сети — покрываются юнит-тестами напрямую.
 */

import type { DailyCandle } from "../src/shared/candles-aggregate";

const STOOQ_HEADER = "Date,Open,High,Low,Close";
const MS_PER_DAY = 86_400_000;

/** Тикер меди (COMEX) — единственный, чья шкала гуляет между провайдерами. */
export const COPPER_TICKER = "hg.f";
/** Ниже — уже $/lb (Yahoo), трогать не нужно. */
export const COPPER_CENTS_MIN = 50;
/** От и выше — несовместимая шкала ($/tonne ~9500), ряд портить нельзя. */
export const COPPER_TONNE_MIN = 2000;
const CENTS_PER_DOLLAR = 100;

/** Медиана массива (нечёт — середина, чёт — среднее двух середин); пусто → null. */
function medianOf(values: number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid];
  if (hi === undefined) return null;
  if (sorted.length % 2 === 1) return hi;
  const lo = sorted[mid - 1];
  if (lo === undefined) return null;
  return (lo + hi) / 2;
}

/**
 * Единая шкала меди: детект по медиане close, а не по имени провайдера.
 * `¢/lb` (медиана [50, 2000)) → OHLC / 100 (volume не трогается);
 * `>= 2000` — несовместимая шкала → Error, чтобы провайдер был пропущен каскадом.
 */
export function normalizeExternalCandleScale(
  ticker: string, source: string, candles: readonly DailyCandle[],
): DailyCandle[] {
  if (ticker !== COPPER_TICKER || candles.length === 0) return [...candles];
  const median = medianOf(candles.map((c) => c.close).filter(Number.isFinite));
  if (median === null || median < COPPER_CENTS_MIN) return [...candles];
  if (median >= COPPER_TONNE_MIN) {
    throw new Error(`hg.f (${source}): unexpected scale — median close ${median}, incompatible units`);
  }
  console.warn(
    `[external-candles] ${COPPER_TICKER} (${source}): cents/lb detected`
    + ` (median close ${median}), dividing OHLC by ${CENTS_PER_DOLLAR}`,
  );
  return candles.map((c) => ({
    ...c,
    open: c.open / CENTS_PER_DOLLAR,
    high: c.high / CENTS_PER_DOLLAR,
    low: c.low / CENTS_PER_DOLLAR,
    close: c.close / CENTS_PER_DOLLAR,
  }));
}

/** Stooq CSV → candles. Throws when the payload is not a valid CSV table. */
export function parseStooqCsv(text: string): DailyCandle[] {
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
  if (lines.length === 0) throw new Error("stooq: empty payload");
  const header = lines[0];
  if (!header || !header.toLowerCase().startsWith(STOOQ_HEADER.toLowerCase())) {
    throw new Error(`stooq: unexpected header ${String(header).slice(0, 40)}`);
  }
  const rows = lines.slice(1);
  if (rows.length === 0) throw new Error("stooq: no data rows");
  const candles: DailyCandle[] = [];
  for (const row of rows) {
    const cells = row.split(",");
    if (cells.length < 5) continue;
    const [date, open, high, low, close] = cells;
    if (!date || !open || !high || !low || !close) continue;
    const openValue = Number(open);
    const highValue = Number(high);
    const lowValue = Number(low);
    const closeValue = Number(close);
    if (![openValue, highValue, lowValue, closeValue].every(Number.isFinite)) continue;
    const candle: DailyCandle = { date, open: openValue, high: highValue, low: lowValue, close: closeValue };
    const volumeRaw = cells[5];
    const volume = volumeRaw === undefined ? Number.NaN : Number(volumeRaw);
    if (Number.isFinite(volume)) candle.volume = volume;
    candles.push(candle);
  }
  if (candles.length === 0) throw new Error("stooq: no parsable rows");
  return candles;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Yahoo Finance v8 chart envelope → candles. */
export function parseYahooChart(raw: unknown): DailyCandle[] {
  if (!isRecord(raw) || !isRecord(raw.chart)) throw new Error("yahoo: bad envelope");
  if (!Array.isArray(raw.chart.result) || raw.chart.result.length === 0) {
    throw new Error("yahoo: empty result");
  }
  const result = raw.chart.result[0];
  if (!isRecord(result)) throw new Error("yahoo: bad result");
  const timestamps = result.timestamp;
  if (!Array.isArray(timestamps)) throw new Error("yahoo: no timestamps");
  const indicators = result.indicators;
  if (!isRecord(indicators) || !Array.isArray(indicators.quote)) {
    throw new Error("yahoo: no quote block");
  }
  const quote = indicators.quote[0];
  if (!isRecord(quote)) throw new Error("yahoo: bad quote block");
  const opens = quote.open;
  const highs = quote.high;
  const lows = quote.low;
  const closes = quote.close;
  const volumes = quote.volume;
  if (!Array.isArray(opens) || !Array.isArray(highs) || !Array.isArray(lows) || !Array.isArray(closes)) {
    throw new Error("yahoo: missing OHLC arrays");
  }
  const candles: DailyCandle[] = [];
  for (let i = 0; i < timestamps.length; i += 1) {
    const ts = timestamps[i];
    const open = opens[i];
    const high = highs[i];
    const low = lows[i];
    const close = closes[i];
    if (typeof ts !== "number" || typeof open !== "number" || typeof high !== "number") continue;
    if (typeof low !== "number" || typeof close !== "number") continue;
    const candle: DailyCandle = {
      date: new Date(ts * 1000).toISOString().slice(0, 10),
      open,
      high,
      low,
      close,
    };
    const volume = Array.isArray(volumes) ? volumes[i] : undefined;
    if (typeof volume === "number" && Number.isFinite(volume)) candle.volume = volume;
    candles.push(candle);
  }
  if (candles.length === 0) throw new Error("yahoo: no parsable rows");
  return candles;
}

/**
 * Yahoo rejects `range` combined with `period1` (HTTP 400), so the window is
 * always expressed as period1/period2.
 */
export function yahooPeriod1(lastTradeDate: string | null): number {
  if (!lastTradeDate) return Math.floor((Date.now() - 730 * MS_PER_DAY) / 1000);
  const parsed = Date.parse(`${lastTradeDate}T00:00:00Z`);
  if (Number.isNaN(parsed)) return Math.floor((Date.now() - 730 * MS_PER_DAY) / 1000);
  return Math.floor(parsed / 1000);
}

export function yahooPeriod2(): number {
  return Math.floor(Date.now() / 1000);
}
