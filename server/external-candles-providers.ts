/**
 * @fileoverview Провайдеры внешних дневных котировок: Yahoo v8 (основной),
 * Stooq, Finnhub, FRED, Twelve Data, FMP, Tiingo и MOEX FORTS (Brent).
 * Разбор ответов защитный: HTTP 200 с текстом лимита не должен дойти до кеша.
 */

import { fetchWithTimeout, isHostCoolingDown } from "./http";
import { parseIssHistory } from "./chart-moex";
import { parseStooqCsv, parseYahooChart, yahooPeriod1, yahooPeriod2 } from "./external-candles-parse";
import type { ExternalTickerSpec } from "./external-candles-spec";
import type { DailyCandle } from "../src/shared/candles-aggregate";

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
const MS_PER_DAY = 86_400_000;
/** Индекс следующего фронтенда Yahoo (круговая ротация) и время ближайшего запроса. */
let yahooHostIdx = 0;
let yahooNextAllowedAt = 0;

export async function fetchStooq(spec: ExternalTickerSpec): Promise<DailyCandle[]> {
  const url = `${STOOQ_URL}${spec.stooq}&i=d`;
  if (isHostCoolingDown(url)) throw new Error(`stooq: host cooling down`);
  const resp = await fetchWithTimeout(url, {
    headers: { "User-Agent": EXTERNAL_UA, Accept: "text/csv,*/*" },
    retries: 1,
  });
  if (!resp.ok) throw new Error(`stooq: HTTP ${resp.status}`);
  return parseStooqCsv(await resp.text());
}

/** Ждёт не меньше yahooMinGapMs между соседними запросами к Yahoo. */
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
export async function fetchYahoo(spec: ExternalTickerSpec, from: string | null): Promise<DailyCandle[]> {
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

export async function fetchFinnhub(spec: ExternalTickerSpec, from: string | null): Promise<DailyCandle[]> {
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

export async function fetchFred(spec: ExternalTickerSpec, from: string | null): Promise<DailyCandle[]> {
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

export async function fetchTwelveData(spec: ExternalTickerSpec): Promise<DailyCandle[]> {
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

/**
 * Фронтовой контракт BR на MOEX FORTS — самый ликвидный (по обороту VALTODAY).
 * Используется и историей cb.f, и минутным контуром (прокси Brent).
 */
export async function resolveFrontBrSecid(): Promise<string> {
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
  return bestSecid;
}

async function fetchMoexBrent(from: string | null): Promise<DailyCandle[]> {
  const bestSecid = await resolveFrontBrSecid();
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

export async function fetchFmp(spec: ExternalTickerSpec): Promise<DailyCandle[]> {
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

export async function fetchTiingoCrypto(spec: ExternalTickerSpec, from: string | null): Promise<DailyCandle[]> {
  const token = process.env.TIINGO_API_KEY;
  if (!token || !spec.tiingoCrypto) throw new Error("tiingo: not configured");
  const start = from ?? "2015-01-01";
  const url = `https://api.tiingo.com/tiingo/crypto/prices`
    + `?tickers=${encodeURIComponent(spec.tiingoCrypto)}&startDate=${encodeURIComponent(start)}&resampleFreq=1day`;
  if (isHostCoolingDown(url)) throw new Error("tiingo: host cooling down");
  // Ключ — заголовком, не в query: иначе он утекает в логи (AGENTS.md §7).
  const resp = await fetchWithTimeout(url, { headers: { Authorization: `Token ${token}` } });
  if (!resp.ok) throw new Error(`tiingo: HTTP ${resp.status}`);
  const raw = (await resp.json()) as Array<{
    priceData?: Array<{ date?: string; open?: number; high?: number; low?: number; close?: number; volume?: number }>;
  }>;
  const rows = Array.isArray(raw) ? raw[0]?.priceData : undefined;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("tiingo: no rows");
  const candles: DailyCandle[] = [];
  for (const r of rows) {
    if (!r.date) continue;
    const { open: o, high: h, low: l, close: cl } = r;
    if (typeof o !== "number" || typeof h !== "number" || typeof l !== "number" || typeof cl !== "number") continue;
    if (![o, h, l, cl].every((v) => Number.isFinite(v) && v > 0)) continue;
    const c: DailyCandle = { date: r.date.slice(0, 10), open: o, high: h, low: l, close: cl };
    if (typeof r.volume === "number" && Number.isFinite(r.volume) && r.volume >= 0) c.volume = r.volume;
    candles.push(c);
  }
  if (candles.length === 0) throw new Error("tiingo: no parsable rows");
  return candles.sort((a, b) => a.date.localeCompare(b.date));
}

export { fetchMoexBrent };
