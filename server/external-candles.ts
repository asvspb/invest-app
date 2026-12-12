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
import { parseIssHistory } from "./chart-moex";
import type { DailyCandle } from "../src/shared/candles-aggregate";

export interface ExternalTickerSpec {
  /** Stooq symbol (used for the CSV endpoint). */
  stooq: string;
  /** Yahoo Finance v8 symbol (primary). */
  yahoo: string;
  /** Optional Finnhub symbol (fallback when FINNHUB_API_KEY is set). */
  finnhub?: { endpoint: "forex" | "crypto"; symbol: string };
  /** Optional FRED series ID (fallback when FRED_API_KEY is set). */
  fred?: string;
  /** Optional Twelve Data symbol (fallback when TWELVEDATA is set). */
  twelvedata?: string;
  /** Optional FMP symbol (fallback when FMP_API_KEY is set). */
  fmp?: string;
  /** Optional Tiingo crypto ticker (when TIINGO_API_KEY is set). */
  tiingoCrypto?: string;
}

export const EXTERNAL_TICKERS: Record<string, ExternalTickerSpec> = {
  xauusd: { stooq: "xauusd", yahoo: "GC=F", twelvedata: "XAU/USD", fmp: "GCUSD", finnhub: { endpoint: "forex", symbol: "OANDA:XAU_USD" } },
  xagusd: { stooq: "xagusd", yahoo: "SI=F", twelvedata: "XAG/USD", fmp: "SIUSD", finnhub: { endpoint: "forex", symbol: "OANDA:XAG_USD" } },
  xptusd: { stooq: "xptusd", yahoo: "PL=F", twelvedata: "XPT/USD", fmp: "PLUSD", finnhub: { endpoint: "forex", symbol: "OANDA:XPT_USD" } },
  "hg.f": { stooq: "hg.f", yahoo: "HG=F", twelvedata: "XCU/USD", fmp: "HGUSD", finnhub: { endpoint: "forex", symbol: "OANDA:XCU_USD" } },
  "cb.f": { stooq: "cb.f", yahoo: "BZ=F", twelvedata: "UKOIL", fmp: "BZUSD", finnhub: { endpoint: "forex", symbol: "OANDA:BCO_USD" }, fred: "DCOILBRENTEU" },
  "cl.f": { stooq: "cl.f", yahoo: "CL=F", twelvedata: "WTI/USD", fmp: "CLUSD", finnhub: { endpoint: "forex", symbol: "OANDA:WTICO_USD" }, fred: "DCOILWTICO" },
  "dx.f": { stooq: "dx.f", yahoo: "DX-Y.NYB", twelvedata: "DXY", fmp: "DX-Y.NYB", fred: "DTWEXBGS" },
  "btc.v": { stooq: "btc.v", yahoo: "BTC-USD", twelvedata: "BTC/USD", fmp: "BTCUSD", tiingoCrypto: "btcusd", finnhub: { endpoint: "crypto", symbol: "BINANCE:BTCUSDT" } },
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

async function fetchFinnhub(spec: ExternalTickerSpec, from: string | null): Promise<DailyCandle[]> {
  const token = process.env.FINNHUB_API_KEY;
  if (!token || !spec.finnhub) throw new Error("finnhub: not configured");
  const url = `https://finnhub.io/api/v1/${spec.finnhub.endpoint}/candle`
    + `?symbol=${encodeURIComponent(spec.finnhub.symbol)}&resolution=D`
    + `&from=${yahooPeriod1(from)}&to=${yahooPeriod2()}&token=${encodeURIComponent(token)}`;
  if (isHostCoolingDown(url)) throw new Error("finnhub: host cooling down");
  const resp = await fetchWithTimeout(url);
  if (!resp.ok) throw new Error(`finnhub: HTTP ${resp.status}`);
  const raw = (await resp.json()) as { s?: string; t?: number[]; o?: number[]; h?: number[]; l?: number[]; c?: number[]; v?: number[] };
  if (raw.s !== "ok" || !Array.isArray(raw.t) || !Array.isArray(raw.o) || !Array.isArray(raw.h) || !Array.isArray(raw.l) || !Array.isArray(raw.c)) {
    throw new Error(`finnhub: bad status ${String(raw.s)}`);
  }
  const candles: DailyCandle[] = [];
  for (let i = 0; i < raw.t.length; i += 1) {
    const ts = raw.t[i], open = raw.o[i], high = raw.h[i], low = raw.l[i], close = raw.c[i];
    if (typeof ts !== "number" || typeof open !== "number" || typeof high !== "number" || typeof low !== "number" || typeof close !== "number") continue;
    const candle: DailyCandle = { date: new Date(ts * 1000).toISOString().slice(0, 10), open, high, low, close };
    const vol = raw.v?.[i];
    if (typeof vol === "number" && Number.isFinite(vol)) candle.volume = vol;
    candles.push(candle);
  }
  if (candles.length === 0) throw new Error("finnhub: no rows");
  return candles;
}

async function fetchFred(spec: ExternalTickerSpec, from: string | null): Promise<DailyCandle[]> {
  const token = process.env.FRED_API_KEY;
  if (!token || !spec.fred) throw new Error("fred: not configured");
  const start = from ?? new Date(Date.now() - 730 * MS_PER_DAY).toISOString().slice(0, 10);
  const url = `https://api.stlouisfed.org/fred/series/observations`
    + `?series_id=${encodeURIComponent(spec.fred)}&api_key=${encodeURIComponent(token)}`
    + `&file_type=json&observation_start=${encodeURIComponent(start)}`;
  if (isHostCoolingDown(url)) throw new Error("fred: host cooling down");
  const resp = await fetchWithTimeout(url);
  if (!resp.ok) throw new Error(`fred: HTTP ${resp.status}`);
  const raw = (await resp.json()) as { observations?: Array<{ date?: string; value?: string }> };
  const obs = raw.observations;
  if (!Array.isArray(obs)) throw new Error("fred: bad payload");
  const candles: DailyCandle[] = [];
  for (const row of obs) {
    if (!row.date || !row.value || row.value === ".") continue;
    const v = Number(row.value);
    if (!Number.isFinite(v) || v <= 0) continue;
    candles.push({ date: row.date, open: v, high: v, low: v, close: v });
  }
  if (candles.length === 0) throw new Error("fred: no rows");
  return candles;
}

async function fetchTwelveData(spec: ExternalTickerSpec): Promise<DailyCandle[]> {
  const token = process.env.TWELVEDATA;
  if (!token || !spec.twelvedata) throw new Error("twelvedata: not configured");
  const url = `https://api.twelvedata.com/time_series`
    + `?symbol=${encodeURIComponent(spec.twelvedata)}&interval=1day&outputsize=550&apikey=${encodeURIComponent(token)}`;
  if (isHostCoolingDown(url)) throw new Error("twelvedata: host cooling down");
  const resp = await fetchWithTimeout(url);
  if (!resp.ok) throw new Error(`twelvedata: HTTP ${resp.status}`);
  const raw = (await resp.json()) as {
    status?: string;
    values?: Array<{ datetime?: string; open?: string; high?: string; low?: string; close?: string; volume?: string }>;
  };
  if (raw.status !== "ok" || !Array.isArray(raw.values)) throw new Error(`twelvedata: bad status ${String(raw.status)}`);
  const candles: DailyCandle[] = [];
  for (const row of raw.values) {
    if (!row.datetime) continue;
    const open = Number(row.open), high = Number(row.high), low = Number(row.low), close = Number(row.close);
    if (![open, high, low, close].every(Number.isFinite)) continue;
    const candle: DailyCandle = { date: row.datetime.slice(0, 10), open, high, low, close };
    const vol = row.volume === undefined ? Number.NaN : Number(row.volume);
    if (Number.isFinite(vol)) candle.volume = vol;
    candles.push(candle);
  }
  if (candles.length === 0) throw new Error("twelvedata: no rows");
  return candles.reverse();
}

async function fetchMoexBrent(from: string | null): Promise<DailyCandle[]> {
  const listUrl = "http://iss.moex.com/iss/engines/futures/markets/forts/boards/RFUD/securities.json"
    + "?iss.meta=off&iss.only=securities,marketdata&securities.columns=SECID,ASSETCODE&marketdata.columns=SECID,VALTODAY";
  const listResp = await fetchWithTimeout(listUrl);
  if (!listResp.ok) throw new Error(`moex forts: HTTP ${listResp.status}`);
  const listJson = (await listResp.json()) as {
    securities?: { data?: unknown[][] };
    marketdata?: { data?: unknown[][] };
  };
  const brSecids = new Set(
    (listJson.securities?.data ?? []).filter((r) => r[1] === "BR").map((r) => String(r[0])),
  );
  let bestSecid = "";
  let bestVal = -1;
  for (const r of listJson.marketdata?.data ?? []) {
    const id = String(r[0]);
    const val = typeof r[1] === "number" ? r[1] : 0;
    if (brSecids.has(id) && val > bestVal) { bestVal = val; bestSecid = id; }
  }
  if (!bestSecid) throw new Error("moex forts: no active BR contract");
  const start = from ?? new Date(Date.now() - 730 * MS_PER_DAY).toISOString().slice(0, 10);
  const till = new Date().toISOString().slice(0, 10);
  const histUrl = `http://iss.moex.com/iss/history/engines/futures/markets/forts/boards/RFUD/securities/${bestSecid}.json`
    + `?from=${start}&till=${till}&history.columns=TRADEDATE,OPEN,HIGH,LOW,CLOSE,VOLUME&iss.meta=off&start=0`;
  const histResp = await fetchWithTimeout(histUrl);
  if (!histResp.ok) throw new Error(`moex forts hist: HTTP ${histResp.status}`);
  const candles = parseIssHistory(await histResp.json());
  if (candles.length === 0) throw new Error("moex forts: no rows");
  return candles;
}

async function fetchFmp(spec: ExternalTickerSpec): Promise<DailyCandle[]> {
  const token = process.env.FMP_API_KEY;
  if (!token || !spec.fmp) throw new Error("fmp: not configured");
  const url = `https://financialmodelingprep.com/stable/historical-price-eod/full`
    + `?symbol=${encodeURIComponent(spec.fmp)}&apikey=${encodeURIComponent(token)}`;
  if (isHostCoolingDown(url)) throw new Error("fmp: host cooling down");
  const resp = await fetchWithTimeout(url);
  if (!resp.ok) throw new Error(`fmp: HTTP ${resp.status}`);
  const raw = (await resp.json()) as Array<{ date?: string; open?: number; high?: number; low?: number; close?: number; volume?: number }>;
  if (!Array.isArray(raw)) throw new Error("fmp: bad payload");
  const candles: DailyCandle[] = [];
  for (const row of raw) {
    if (!row.date) continue;
    const { open, high, low, close, volume } = row;
    if (typeof open !== "number" || typeof high !== "number" || typeof low !== "number" || typeof close !== "number") continue;
    const candle: DailyCandle = { date: row.date.slice(0, 10), open, high, low, close };
    if (typeof volume === "number" && Number.isFinite(volume)) candle.volume = volume;
    candles.push(candle);
  }
  if (candles.length === 0) throw new Error("fmp: no rows");
  return candles.sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchTiingoCrypto(spec: ExternalTickerSpec, from: string | null): Promise<DailyCandle[]> {
  const token = process.env.TIINGO_API_KEY;
  if (!token || !spec.tiingoCrypto) throw new Error("tiingo: not configured");
  const start = from ?? "2015-01-01";
  const url = `https://api.tiingo.com/tiingo/crypto/prices`
    + `?tickers=${encodeURIComponent(spec.tiingoCrypto)}&startDate=${encodeURIComponent(start)}&resampleFreq=1day&token=${encodeURIComponent(token)}`;
  if (isHostCoolingDown(url)) throw new Error("tiingo: host cooling down");
  const resp = await fetchWithTimeout(url);
  if (!resp.ok) throw new Error(`tiingo: HTTP ${resp.status}`);
  const raw = (await resp.json()) as Array<{
    priceData?: Array<{ date?: string; open?: number; high?: number; low?: number; close?: number; volume?: number }>;
  }>;
  const rows = Array.isArray(raw) ? raw[0]?.priceData : undefined;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("tiingo: no rows");
  const candles: DailyCandle[] = [];
  for (const r of rows) {
    if (!r.date || typeof r.open !== "number" || typeof r.high !== "number" || typeof r.low !== "number" || typeof r.close !== "number") continue;
    const c: DailyCandle = { date: r.date.slice(0, 10), open: r.open, high: r.high, low: r.low, close: r.close };
    if (typeof r.volume === "number" && Number.isFinite(r.volume)) c.volume = r.volume;
    candles.push(c);
  }
  if (candles.length === 0) throw new Error("tiingo: no parsable rows");
  return candles.sort((a, b) => a.date.localeCompare(b.date));
}

export interface ExternalFetchResult {
  candles: DailyCandle[];
  source: "stooq" | "yahoo" | "twelvedata" | "fmp" | "tiingo" | "finnhub" | "fred" | "moex_forts";
}

/**
 * Daily candles for a whitelisted external ticker: Yahoo → Twelve Data → Stooq → FRED → Finnhub.
 * Throws when all sources fail — the caller then serves stale cache.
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
  if (spec.tiingoCrypto) {
    try {
      return { candles: await fetchTiingoCrypto(spec, from), source: "tiingo" };
    } catch { /* fall through */ }
  }
  try {
    return { candles: await fetchFmp(spec), source: "fmp" };
  } catch { /* fall through */ }
  try {
    return { candles: await fetchTwelveData(spec), source: "twelvedata" };
  } catch { /* fall through */ }
  const isRateLimit = /HTTP 429/.test(yahooError.message);
  if (!isRateLimit) {
    try {
      return { candles: await fetchStooq(spec), source: "stooq" };
    } catch { /* fall through */ }
  }
  if (ticker === "cb.f") {
    try {
      return { candles: await fetchMoexBrent(from), source: "moex_forts" };
    } catch { /* fall through */ }
  }
  try {
    return { candles: await fetchFred(spec, from), source: "fred" };
  } catch { /* fall through */ }
  try {
    return { candles: await fetchFinnhub(spec, from), source: "finnhub" };
  } catch (finnhubError) {
    const stooqPart = isRateLimit ? "skipped: rate limit" : "failed";
    throw new Error(
      `external ${ticker}: yahoo failed (${yahooError.message}), stooq (${stooqPart}), finnhub (${(finnhubError as Error).message})`,
    );
  }
}
