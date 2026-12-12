/**
 * @fileoverview External daily candles for whitelisted chart tickers: the provider
 * chain (Yahoo → Tiingo → FMP → Twelve Data → Stooq → MOEX FORTS → FRED → Finnhub)
 * with stale-cache fallback on the caller side.
 *
 * Реестр тикеров живёт в `external-candles-spec.ts`, провайдеры — в
 * `external-candles-providers.ts` (лимит 300 строк на файл, AGENTS.md §6.1);
 * публичные имена реэкспортируются здесь, чтобы импорты не зависели от разбиения.
 */

import { EXTERNAL_TICKERS, isExternalTicker, type ExternalTickerSpec } from "./external-candles-spec";
import {
  fetchFinnhub, fetchFmp, fetchFred, fetchMoexBrent, fetchStooq,
  fetchTiingoCrypto, fetchTwelveData, fetchYahoo,
} from "./external-candles-providers";
import type { DailyCandle } from "../src/shared/candles-aggregate";

export { EXTERNAL_TICKERS, isExternalTicker, type ExternalTickerSpec } from "./external-candles-spec";
export { parseStooqCsv, parseYahooChart, yahooPeriod1, yahooPeriod2 } from "./external-candles-parse";
export { setYahooMinGapMs } from "./external-candles-providers";

export interface ExternalFetchResult {
  candles: DailyCandle[];
  source: "stooq" | "yahoo" | "twelvedata" | "fmp" | "tiingo" | "finnhub" | "fred" | "moex_forts";
}

/**
 * Daily candles for a whitelisted external ticker: Yahoo → Tiingo → FMP →
 * Twelve Data → Stooq → (Brent) MOEX FORTS → FRED → Finnhub.
 * Throws when all sources fail — the caller then serves stale cache.
 */
export async function fetchExternalByProvider(
  ticker: string,
  from: string | null,
  provider: string,
): Promise<ExternalFetchResult> {
  const spec = EXTERNAL_TICKERS[ticker];
  if (!spec) throw new Error(`unknown external ticker ${ticker}`);
  if (provider === "yahoo") return { candles: await fetchYahoo(spec, from), source: "yahoo" };
  if (provider === "fmp") return { candles: await fetchFmp(spec), source: "fmp" };
  if (provider === "twelvedata") return { candles: await fetchTwelveData(spec), source: "twelvedata" };
  if (provider === "stooq") return { candles: await fetchStooq(spec), source: "stooq" };
  if (provider === "fred") return { candles: await fetchFred(spec, from), source: "fred" };
  if (provider === "tiingo") return { candles: await fetchTiingoCrypto(spec, from), source: "tiingo" };
  if (provider === "moex" && ticker === "cb.f") return { candles: await fetchMoexBrent(from), source: "moex_forts" };
  return fetchExternalDaily(ticker, from);
}

export async function fetchExternalDaily(
  ticker: string,
  from: string | null,
): Promise<ExternalFetchResult> {
  const spec: ExternalTickerSpec | undefined = EXTERNAL_TICKERS[ticker];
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
