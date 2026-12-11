/**
 * @fileoverview External daily candles: Yahoo Finance v8 with automatic Stooq CSV
 * fallback (plan-charts-v2 §2, Этап 1). Whitelisted tickers only.
 *
 * Yahoo returns a JSON chart envelope, Stooq serves plain CSV. Both are parsed
 * defensively: an HTTP 200 with a rate-limit text must never reach the cache.
 * Yahoo — основной источник: Stooq с нашей сети отдаёт 403/HTML-челлендж,
 * а Yahoo лимитирует частоту запросов, поэтому лишних обращений к нему нет.
 */

import { fetchWithTimeout, isHostCoolingDown } from "./http";
import type { DailyCandle } from "../src/shared/candles-aggregate";

export interface ExternalTickerSpec {
  /** Stooq symbol (used for the CSV endpoint). */
  stooq: string;
  /** Yahoo Finance v8 symbol (fallback). */
  yahoo: string;
}

export const EXTERNAL_TICKERS: Record<string, ExternalTickerSpec> = {
  xauusd: { stooq: "xauusd", yahoo: "GC=F" },
  xagusd: { stooq: "xagusd", yahoo: "SI=F" },
  xptusd: { stooq: "xptusd", yahoo: "PL=F" },
  "hg.f": { stooq: "hg.f", yahoo: "HG=F" },
  "cb.f": { stooq: "cb.f", yahoo: "BZ=F" },
  "cl.f": { stooq: "cl.f", yahoo: "CL=F" },
  "dx.f": { stooq: "dx.f", yahoo: "DX-Y.NYB" },
  "btc.v": { stooq: "btc.v", yahoo: "BTC-USD" },
};

export function isExternalTicker(ticker: string): boolean {
  return Object.prototype.hasOwnProperty.call(EXTERNAL_TICKERS, ticker);
}

const STOOQ_URL = "https://stooq.com/q/d/l/?s=";
/** Фронтенды Yahoo: лимиты у них раздельные, при 429 переключаемся на второй. */
const YAHOO_HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"] as const;
/** Минимальный интервал между любыми двумя запросами к Yahoo (квота по частоте).
 *  Лимит Yahoo — по IP, поэтому пауза общая для обоих фронтендов. */
let yahooMinGapMs = 10_000;

/** Тестовый seam: в тестах пауза не нужна. */
export function setYahooMinGapMs(ms: number): void {
  yahooMinGapMs = Math.max(0, ms);
}
/** Yahoo и Stooq режут запросы с голым "Mozilla/5.0" — нужен полный UA браузера. */
const EXTERNAL_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const STOOQ_HEADER = "Date,Open,High,Low,Close";
const MS_PER_DAY = 86_400_000;
/** Индекс следующего фронтенда Yahoo (круговая ротация) и время ближайшего запроса. */
let yahooHostIdx = 0;
let yahooNextAllowedAt = 0;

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

async function fetchStooq(spec: ExternalTickerSpec): Promise<DailyCandle[]> {
  const url = `${STOOQ_URL}${spec.stooq}&i=d`;
  if (isHostCoolingDown(url)) throw new Error(`stooq: host cooling down`);
  const resp = await fetchWithTimeout(url, {
    headers: { "User-Agent": EXTERNAL_UA, Accept: "text/csv,*/*" },
    retries: 1,
  });
  if (!resp.ok) throw new Error(`stooq: HTTP ${resp.status}`);
  return parseStooqCsv(await resp.text());
}

/** Ждёт не меньше YAHOO_MIN_GAP_MS между соседними запросами к Yahoo. */
async function waitYahooGap(): Promise<void> {
  const now = Date.now();
  const wait = yahooNextAllowedAt - now;
  if (wait > 0) await new Promise((resolve) => { setTimeout(resolve, wait); });
  yahooNextAllowedAt = Date.now() + yahooMinGapMs;
}

/**
 * Запрос к Yahoo с чередованием фронтендов: при 429 первого хоста пробуем второй
 * (лимиты раздельные). Каждый ответ 429 оставляет хост в cooldown — мы его не трогаем.
 */
async function fetchYahoo(spec: ExternalTickerSpec, from: string | null): Promise<DailyCandle[]> {
  let lastError: Error = new Error("yahoo: all hosts cooling down");
  for (let i = 0; i < YAHOO_HOSTS.length; i++) {
    const host = YAHOO_HOSTS[(yahooHostIdx + i) % YAHOO_HOSTS.length]!;
    const url = `https://${host}/v8/finance/chart/${encodeURIComponent(spec.yahoo)}`
      + `?interval=1d&period1=${yahooPeriod1(from)}&period2=${yahooPeriod2()}`;
    if (isHostCoolingDown(url)) continue;
    await waitYahooGap();
    const resp = await fetchWithTimeout(url, {
      headers: { "User-Agent": EXTERNAL_UA, Accept: "application/json" },
    });
    if (resp.ok) {
      yahooHostIdx = (yahooHostIdx + i + 1) % YAHOO_HOSTS.length;
      return parseYahooChart(await resp.json());
    }
    lastError = new Error(`yahoo(${host}): HTTP ${resp.status}`);
    // При лимите частоты второй хост ещё жив — пробуем его; прочие ошибки фатальны.
    if (resp.status !== 429) break;
  }
  throw lastError;
}

export interface ExternalFetchResult {
  candles: DailyCandle[];
  source: "stooq" | "yahoo";
}

/**
 * Daily candles for a whitelisted external ticker: Stooq first, Yahoo as fallback.
 * Throws when both sources fail — the caller then serves stale cache.
 */
export async function fetchExternalDaily(
  ticker: string,
  from: string | null,
): Promise<ExternalFetchResult> {
  const spec = EXTERNAL_TICKERS[ticker];
  if (!spec) throw new Error(`unknown external ticker ${ticker}`);
  let yahooError: Error | null = null;
  try {
    return { candles: await fetchYahoo(spec, from), source: "yahoo" };
  } catch (error) {
    yahooError = error as Error;
  }
  // При лимите частоты второй провайдер не поможет (Stooq с нашей сети отдаёт 403) —
  // лишний запрос только тратит время.
  if (/HTTP 429/.test(yahooError.message)) {
    throw new Error(`external ${ticker}: yahoo failed (${yahooError.message}), stooq failed (skipped: rate limit)`);
  }
  try {
    return { candles: await fetchStooq(spec), source: "stooq" };
  } catch (stooqError) {
    throw new Error(
      `external ${ticker}: yahoo failed (${yahooError.message}), stooq failed (${(stooqError as Error).message})`,
    );
  }
}
