/**
 * @fileoverview Медленная полоса котировок (10 мин): Yahoo → FMP → TwelveData → Stooq.
 * Бесплатного 1-мин источника для DXY/WTI/меди/серебра/платины нет, поэтому
 * обновление идёт раз в 10 минут; суточные капы FMP/TwelveData защищают бюджет.
 */

import { fetchWithTimeout, isHostCoolingDown } from "./http";
import { EXTERNAL_TICKERS } from "./external-candles-spec";
import { consumeQuota } from "./quote-providers";
import type { DailyCandle } from "../src/shared/candles-aggregate";

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Медленная полоса (10 мин): Yahoo → FMP → TwelveData → Stooq.
 * FMP/TwelveData ограничены суточными капами — при исчерпании провайдер
 * пропускается без сетевого запроса.
 */
export async function fetchSlowLaneQuote(ticker: string): Promise<DailyCandle | null> {
  const spec = EXTERNAL_TICKERS[ticker];
  if (!spec) throw new Error(`unknown slow ticker ${ticker}`);
  // Yahoo: короткий диапазон, отдаёт последние бары.
  const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(spec.yahoo)}`
    + "?range=5d&interval=1d";
  if (!isHostCoolingDown(yahooUrl)) {
    try {
      const resp = await fetchWithTimeout(yahooUrl, { headers: { "User-Agent": "Mozilla/5.0" } });
      if (resp.ok) {
        const json = (await resp.json()) as { chart?: { result?: Array<{ timestamp?: number[]; indicators?: { quote?: Array<{ open?: number[]; high?: number[]; low?: number[]; close?: number[] }> } }> } };
        const result = json.chart?.result?.[0];
        const ts = result?.timestamp;
        const quote = result?.indicators?.quote?.[0];
        if (Array.isArray(ts) && quote) {
          for (let i = ts.length - 1; i >= 0; i -= 1) {
            const t = ts[i];
            const o = quote.open?.[i], h = quote.high?.[i], l = quote.low?.[i], c = quote.close?.[i];
            if (typeof t !== "number" || o === undefined || h === undefined || l === undefined || c === undefined) continue;
            if (![o, h, l, c].every((v) => Number.isFinite(v) && v > 0)) continue;
            return { date: new Date(t * 1000).toISOString().slice(0, 10), open: o, high: h, low: l, close: c };
          }
        }
      }
    } catch { /* fall through */ }
  }
  if (spec.fmp && consumeQuota("fmp")) {
    try {
      const token = process.env.FMP_API_KEY;
      if (token) {
        const url = `https://financialmodelingprep.com/stable/historical-price-eod/full`
          + `?symbol=${encodeURIComponent(spec.fmp)}&apikey=${encodeURIComponent(token)}`;
        const resp = await fetchWithTimeout(url);
        if (resp.ok) {
          const raw = (await resp.json()) as Array<{ date?: string; open?: number; high?: number; low?: number; close?: number }>;
          const last = Array.isArray(raw) ? raw.at(-1) : undefined;
          const o = num(last?.open), h = num(last?.high), l = num(last?.low), c = num(last?.close);
          if (last?.date && o !== null && h !== null && l !== null && c !== null) {
            return { date: last.date.slice(0, 10), open: o, high: h, low: l, close: c };
          }
        }
      }
    } catch { /* fall through */ }
  }
  if (spec.twelvedata && consumeQuota("twelvedata")) {
    try {
      const token = process.env.TWELVEDATA;
      if (token) {
        const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(spec.twelvedata)}`
          + "&interval=1day&outputsize=2&apikey=" + encodeURIComponent(token);
        const resp = await fetchWithTimeout(url);
        if (resp.ok) {
          const json = (await resp.json()) as { status?: string; values?: Array<{ datetime?: string; open?: string; high?: string; low?: string; close?: string }> };
          const row = json.status === "ok" ? json.values?.at(-1) : undefined;
          const o = num(Number(row?.open)), h = num(Number(row?.high)), l = num(Number(row?.low)), c = num(Number(row?.close));
          if (row?.datetime && o !== null && h !== null && l !== null && c !== null) {
            return { date: row.datetime.slice(0, 10), open: o, high: h, low: l, close: c };
          }
        }
      }
    } catch { /* fall through */ }
  }
  // Stooq — последний бесплатный без ключа.
  try {
    const url = `https://stooq.com/q/d/l/?s=${encodeURIComponent(spec.stooq)}&i=d`;
    const resp = await fetchWithTimeout(url, { headers: { "User-Agent": "Mozilla/5.0", Accept: "text/csv,*/*" } });
    if (resp.ok) {
      const text = await resp.text();
      const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
      const last = lines.at(-1)?.split(",");
      const o = num(Number(last?.[1])), h = num(Number(last?.[2])), l = num(Number(last?.[3])), c = num(Number(last?.[4]));
      if (last?.[0] && o !== null && h !== null && l !== null && c !== null) {
        return { date: last[0].slice(0, 10), open: o, high: h, low: l, close: c };
      }
    }
  } catch { /* fall through */ }
  return null;
}
