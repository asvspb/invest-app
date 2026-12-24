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
import { normalizeExternalCandleScale } from "./external-candles-parse";
import type { DailyCandle } from "../src/shared/candles-aggregate";

export { EXTERNAL_TICKERS, isExternalTicker, type ExternalTickerSpec } from "./external-candles-spec";
export {
  normalizeExternalCandleScale, parseStooqCsv, parseYahooChart, yahooPeriod1, yahooPeriod2,
} from "./external-candles-parse";
export { setYahooMinGapMs } from "./external-candles-providers";

export interface ExternalFetchResult {
  candles: DailyCandle[];
  source: "stooq" | "yahoo" | "twelvedata" | "fmp" | "tiingo" | "finnhub" | "fred" | "moex_forts";
}

/** Минимальная доля баров с объёмом > 0, чтобы считать ряд объёмным. */
export const MIN_VOLUME_COVERAGE = 0.5;

function volumeBarCount(candles: readonly DailyCandle[]): number {
  let n = 0;
  for (const c of candles) {
    if (c.volume !== undefined && Number.isFinite(c.volume) && c.volume > 0) n += 1;
  }
  return n;
}

/** Достаточно ли в ряду баров с пригодным объёмом (>= minCoverage). */
export function hasUsableVolume(
  candles: readonly DailyCandle[],
  minCoverage = MIN_VOLUME_COVERAGE,
): boolean {
  if (candles.length === 0) return false;
  return volumeBarCount(candles) / candles.length >= minCoverage;
}

/** true — тикер ожидает объём, но провайдер отдал ряд без пригодного объёма. */
export function isPriceOnlyDegradedExternal(ticker: string, candles: readonly DailyCandle[]): boolean {
  const spec = EXTERNAL_TICKERS[ticker];
  return Boolean(spec?.expectsVolume && !hasUsableVolume(candles));
}

function warnVolumeMissing(
  ticker: string, source: ExternalFetchResult["source"], candles: readonly DailyCandle[], tryingNext: boolean,
): void {
  const tail = tryingNext ? ", trying next provider" : "";
  console.warn(
    `[external-candles] ${ticker}: provider ${source} returned ${candles.length} bars`
    + ` without usable volume (${volumeBarCount(candles)}/${candles.length})${tail}`,
  );
}

/**
 * Daily candles for a whitelisted external ticker: Yahoo → Tiingo → FMP →
 * Twelve Data → Stooq → (Brent) MOEX FORTS → FRED → Finnhub.
 * При expectsVolume провайдер без объёма пропускается (сохраняется как
 * price-only fallback, если все объёмные источники упали).
 * Throws when all sources fail — the caller then serves stale cache.
 */
export async function fetchExternalByProvider(
  ticker: string,
  from: string | null,
  provider: string,
): Promise<ExternalFetchResult> {
  const spec = EXTERNAL_TICKERS[ticker];
  if (!spec) throw new Error(`unknown external ticker ${ticker}`);
  let result: ExternalFetchResult | null = null;
  if (provider === "yahoo") result = { candles: await fetchYahoo(spec, from), source: "yahoo" };
  else if (provider === "fmp") result = { candles: await fetchFmp(spec), source: "fmp" };
  else if (provider === "twelvedata") result = { candles: await fetchTwelveData(spec), source: "twelvedata" };
  else if (provider === "stooq") result = { candles: await fetchStooq(spec), source: "stooq" };
  else if (provider === "fred") result = { candles: await fetchFred(spec, from), source: "fred" };
  else if (provider === "tiingo") result = { candles: await fetchTiingoCrypto(spec, from), source: "tiingo" };
  else if (provider === "moex" && ticker === "cb.f") result = { candles: await fetchMoexBrent(from), source: "moex_forts" };
  else return fetchExternalDaily(ticker, from);
  // Шкальный guard меди (¢/lb → $/lb; $/tonne → Error): до проверки объёма и возврата.
  result.candles = normalizeExternalCandleScale(ticker, result.source, result.candles);
  if (spec.expectsVolume && !hasUsableVolume(result.candles)) {
    warnVolumeMissing(ticker, result.source, result.candles, false);
  }
  return result;
}

export async function fetchExternalDaily(
  ticker: string,
  from: string | null,
): Promise<ExternalFetchResult> {
  const spec: ExternalTickerSpec | undefined = EXTERNAL_TICKERS[ticker];
  if (!spec) throw new Error(`unknown external ticker ${ticker}`);
  let yahooError: Error | null = null;
  let priceOnlyFallback: ExternalFetchResult | null = null;
  const accept = (candles: DailyCandle[], source: ExternalFetchResult["source"]): ExternalFetchResult | null => {
    // Шкальный guard меди: throw здесь перехватывается try/catch ветки провайдера
    // и даёт шанс следующему провайдеру каскада (§1.1 ТЗ M1).
    const normalized = normalizeExternalCandleScale(ticker, source, candles);
    if (normalized.length === 0) return null;
    if (!spec.expectsVolume || hasUsableVolume(normalized)) return { candles: normalized, source };
    warnVolumeMissing(ticker, source, normalized, true);
    if (!priceOnlyFallback) priceOnlyFallback = { candles: normalized, source };
    return null;
  };
  try {
    const ok = accept(await fetchYahoo(spec, from), "yahoo");
    if (ok) return ok;
  } catch (error) { yahooError = error as Error; }
  if (spec.tiingoCrypto) {
    try { const ok = accept(await fetchTiingoCrypto(spec, from), "tiingo"); if (ok) return ok; } catch { /* fall through */ }
  }
  try { const ok = accept(await fetchFmp(spec), "fmp"); if (ok) return ok; } catch { /* fall through */ }
  try { const ok = accept(await fetchTwelveData(spec), "twelvedata"); if (ok) return ok; } catch { /* fall through */ }
  const isRateLimit = yahooError !== null && /HTTP 429/.test(yahooError.message);
  if (!isRateLimit) {
    try { const ok = accept(await fetchStooq(spec), "stooq"); if (ok) return ok; } catch { /* fall through */ }
  }
  if (ticker === "cb.f") {
    try { const ok = accept(await fetchMoexBrent(from), "moex_forts"); if (ok) return ok; } catch { /* fall through */ }
  }
  try { const ok = accept(await fetchFred(spec, from), "fred"); if (ok) return ok; } catch { /* fall through */ }
  try { const ok = accept(await fetchFinnhub(spec, from), "finnhub"); if (ok) return ok; } catch (finnhubError) {
    if (priceOnlyFallback) {
      const fallback = priceOnlyFallback as ExternalFetchResult;
      console.warn(`[external-candles] ${ticker}: all volume-capable providers failed, using price-only fallback ${fallback.source}`);
      return fallback;
    }
    const stooqPart = isRateLimit ? "skipped: rate limit" : "failed";
    throw new Error(
      `external ${ticker}: yahoo failed (${yahooError?.message ?? "failed"}), stooq (${stooqPart}), finnhub (${(finnhubError as Error).message})`,
    );
  }
  if (priceOnlyFallback) {
    const fallback = priceOnlyFallback as ExternalFetchResult;
    console.warn(`[external-candles] ${ticker}: all volume-capable providers failed, using price-only fallback ${fallback.source}`);
    return fallback;
  }
  const stooqPart = isRateLimit ? "skipped: rate limit" : "failed";
  throw new Error(`external ${ticker}: yahoo failed (${yahooError?.message ?? "failed"}), stooq (${stooqPart}), finnhub (unavailable)`);
}
