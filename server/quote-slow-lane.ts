/**
 * @fileoverview Медленная полоса котировок (10 мин): Yahoo → FMP → TwelveData → Stooq.
 * Бесплатного 1-мин источника для DXY/WTI/меди/серебра/платины нет, поэтому
 * обновление идёт раз в 10 минут; суточные капы FMP/TwelveData защищают бюджет.
 */

import { fetchWithTimeout, isHostCoolingDown } from "./http";
import { normalizeExternalCandleScale } from "./external-candles";
import { EXTERNAL_TICKERS } from "./external-candles-spec";
import { consumeQuota } from "./quote-providers";
import type { DailyCandle } from "../src/shared/candles-aggregate";

/** Хосты Yahoo: основной и резервный (rate-limit у query1). */
const YAHOO_HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/** Бар из набора значений: берём ПОСЛЕДНИЙ (свежий) по дате. */
export function newestByDate<T extends { date: string }>(rows: T[]): T | null {
  let best: T | null = null;
  for (const row of rows) {
    if (!row.date) continue;
    if (!best || row.date > best.date) best = row;
  }
  return best;
}

/**
 * Нормализация шкалы последнего бара (медь hg.f: ¢/lb → $/lb; $/tonne — отказ).
 * Несовместимая шкала → null, чтобы каскад перешёл к следующему провайдеру.
 */
function scaleSlowBar(ticker: string, source: string, bar: DailyCandle | null): DailyCandle | null {
  if (!bar) return null;
  try {
    return normalizeExternalCandleScale(ticker, source, [bar])[0] ?? null;
  } catch (error) {
    console.warn(`Quote slow ${source} ${ticker}: scale rejected — ${(error as Error).message}`);
    return null;
  }
}

/** Yahoo: короткий диапазон, отдаёт последние бары. */
async function fetchYahooSlow(symbol: string, ticker: string): Promise<DailyCandle | null> {
  for (const host of YAHOO_HOSTS) {
    const url = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}`
      + "?range=5d&interval=1d";
    if (isHostCoolingDown(url)) continue;
    try {
      const resp = await fetchWithTimeout(url, { headers: { "User-Agent": "Mozilla/5.0" } });
      if (!resp.ok) continue;
      const json = (await resp.json()) as {
        chart?: { result?: Array<{ timestamp?: number[]; indicators?: { quote?: Array<{ open?: number[]; high?: number[]; low?: number[]; close?: number[] }> } }> };
      };
      const result = json.chart?.result?.[0];
      const ts = result?.timestamp;
      const quote = result?.indicators?.quote?.[0];
      if (!Array.isArray(ts) || !quote) continue;
      const rows: DailyCandle[] = [];
      for (let i = 0; i < ts.length; i += 1) {
        const t = ts[i];
        const o = quote.open?.[i], h = quote.high?.[i], l = quote.low?.[i], c = quote.close?.[i];
        if (typeof t !== "number" || o === undefined || h === undefined || l === undefined || c === undefined) continue;
        if (![o, h, l, c].every((v) => Number.isFinite(v) && v > 0)) continue;
        rows.push({ date: new Date(t * 1000).toISOString().slice(0, 10), open: o, high: h, low: l, close: c });
      }
      const last = newestByDate(rows);
      if (last) return scaleSlowBar(ticker, "yahoo", last);
    } catch (error) {
      console.warn(`Quote slow yahoo ${ticker}:`, (error as Error).message);
    }
  }
  return null;
}

/** FMP: годовая история EOD — берём самый свежий бар по дате. */
async function fetchFmpSlow(symbol: string, ticker: string): Promise<DailyCandle | null> {
  const token = process.env.FMP_API_KEY;
  if (!token) return null;
  const url = `https://financialmodelingprep.com/stable/historical-price-eod/full`
    + `?symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(token)}`;
  if (isHostCoolingDown(url)) return null;
  // Квота списывается только при реальном запросе (ключ есть, хост не в паузе).
  if (!consumeQuota("fmp")) return null;
  try {
    const resp = await fetchWithTimeout(url);
    if (!resp.ok) return null;
    const raw = (await resp.json()) as Array<{ date?: string; open?: number; high?: number; low?: number; close?: number }>;
    if (!Array.isArray(raw)) return null;
    const rows: DailyCandle[] = [];
    for (const item of raw) {
      const o = num(item?.open), h = num(item?.high), l = num(item?.low), c = num(item?.close);
      if (!item?.date || o === null || h === null || l === null || c === null) continue;
      rows.push({ date: item.date.slice(0, 10), open: o, high: h, low: l, close: c });
    }
    return scaleSlowBar(ticker, "fmp", newestByDate(rows));
  } catch (error) {
    console.warn(`Quote slow fmp ${ticker}:`, (error as Error).message);
    return null;
  }
}

/** TwelveData: values приходят от новых к старым — берём максимум по дате. */
async function fetchTwelveDataSlow(symbol: string, ticker: string): Promise<DailyCandle | null> {
  const token = process.env.TWELVEDATA;
  if (!token) return null;
  const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}`
    + "&interval=1day&outputsize=2&apikey=" + encodeURIComponent(token);
  if (isHostCoolingDown(url)) return null;
  if (!consumeQuota("twelvedata")) return null;
  try {
    const resp = await fetchWithTimeout(url);
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
      status?: string;
      values?: Array<{ datetime?: string; open?: string; high?: string; low?: string; close?: string }>;
    };
    if (json.status !== "ok" || !Array.isArray(json.values)) return null;
    const rows: DailyCandle[] = [];
    for (const row of json.values) {
      const o = num(Number(row?.open)), h = num(Number(row?.high));
      const l = num(Number(row?.low)), c = num(Number(row?.close));
      if (!row?.datetime || o === null || h === null || l === null || c === null) continue;
      rows.push({ date: row.datetime.slice(0, 10), open: o, high: h, low: l, close: c });
    }
    return scaleSlowBar(ticker, "twelvedata", newestByDate(rows));
  } catch (error) {
    console.warn(`Quote slow twelvedata ${ticker}:`, (error as Error).message);
    return null;
  }
}

/** Stooq — последний бесплатный без ключа; CSV с заголовком. */
async function fetchStooqSlow(symbol: string, ticker: string): Promise<DailyCandle | null> {
  const url = `https://stooq.com/q/d/l/?s=${encodeURIComponent(symbol)}&i=d`;
  if (isHostCoolingDown(url)) return null;
  try {
    const resp = await fetchWithTimeout(url, { headers: { "User-Agent": "Mozilla/5.0", Accept: "text/csv,*/*" } });
    if (!resp.ok) return null;
    const text = await resp.text();
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    // Без заголовка отдаётся HTML-челлендж — такой ответ мусор, а не CSV.
    if (!lines[0]?.toLowerCase().startsWith("date,open,high,low,close")) return null;
    const rows: DailyCandle[] = [];
    for (const line of lines.slice(1)) {
      const cells = line.split(",");
      const o = num(Number(cells[1])), h = num(Number(cells[2]));
      const l = num(Number(cells[3])), c = num(Number(cells[4]));
      if (!cells[0] || o === null || h === null || l === null || c === null) continue;
      rows.push({ date: cells[0].slice(0, 10), open: o, high: h, low: l, close: c });
    }
    return scaleSlowBar(ticker, "stooq", newestByDate(rows));
  } catch (error) {
    console.warn(`Quote slow stooq ${ticker}:`, (error as Error).message);
    return null;
  }
}

/**
 * Медленная полоса (10 мин): Yahoo → FMP → TwelveData → Stooq.
 * FMP/TwelveData ограничены суточными капами — при исчерпании или отсутствии
 * ключа провайдер пропускается без сетевого запроса.
 */
export async function fetchSlowLaneQuote(ticker: string): Promise<DailyCandle | null> {
  const spec = EXTERNAL_TICKERS[ticker];
  if (!spec) throw new Error(`unknown slow ticker ${ticker}`);
  const yahoo = await fetchYahooSlow(spec.yahoo, ticker);
  if (yahoo) return yahoo;
  if (spec.fmp) {
    const fmp = await fetchFmpSlow(spec.fmp, ticker);
    if (fmp) return fmp;
  }
  if (spec.twelvedata) {
    const twelve = await fetchTwelveDataSlow(spec.twelvedata, ticker);
    if (twelve) return twelve;
  }
  return fetchStooqSlow(spec.stooq, ticker);
}
