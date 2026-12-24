/**
 * @fileoverview Реестр внешних тикеров графа: символы для каждого провайдера.
 * Вынесено из external-candles, чтобы модуль не превышал 300 строк.
 */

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
  /** Ожидается ли биржевой объём: провайдеры без объёма пропускаются (кроме price-only fallback). */
  expectsVolume: boolean;
}

export const EXTERNAL_TICKERS: Record<string, ExternalTickerSpec> = {
  xauusd: { stooq: "xauusd", yahoo: "GC=F", twelvedata: "XAU/USD", fmp: "GCUSD", finnhub: { endpoint: "forex", symbol: "OANDA:XAU_USD" }, expectsVolume: true },
  xagusd: { stooq: "xagusd", yahoo: "SI=F", twelvedata: "XAG/USD", fmp: "SIUSD", finnhub: { endpoint: "forex", symbol: "OANDA:XAG_USD" }, expectsVolume: true },
  xptusd: { stooq: "xptusd", yahoo: "PL=F", twelvedata: "XPT/USD", fmp: "PLUSD", finnhub: { endpoint: "forex", symbol: "OANDA:XPT_USD" }, expectsVolume: true },
  "hg.f": { stooq: "hg.f", yahoo: "HG=F", twelvedata: "XCU/USD", fmp: "HGUSD", finnhub: { endpoint: "forex", symbol: "OANDA:XCU_USD" }, expectsVolume: true },
  "cb.f": { stooq: "cb.f", yahoo: "BZ=F", twelvedata: "UKOIL", fmp: "BZUSD", finnhub: { endpoint: "forex", symbol: "OANDA:BCO_USD" }, fred: "DCOILBRENTEU", expectsVolume: true },
  "cl.f": { stooq: "cl.f", yahoo: "CL=F", twelvedata: "WTI/USD", fmp: "CLUSD", finnhub: { endpoint: "forex", symbol: "OANDA:WTICO_USD" }, fred: "DCOILWTICO", expectsVolume: true },
  // dx.f без fred: FRED-серия DTWEXBGS — это Broad Dollar Index (другая шкала,
  // +12–18 п. над DXY), её плоские бары O=H=L=C не имеют права быть fallback
  // для DX-Y.NYB (микс источников давал «призрачные точки» над свечами).
  "dx.f": { stooq: "dx.f", yahoo: "DX-Y.NYB", twelvedata: "DXY", fmp: "DX-Y.NYB", expectsVolume: false },
  "btc.v": { stooq: "btc.v", yahoo: "BTC-USD", twelvedata: "BTC/USD", fmp: "BTCUSD", tiingoCrypto: "btcusd", finnhub: { endpoint: "crypto", symbol: "BINANCE:BTCUSDT" }, expectsVolume: true },
};

export function isExternalTicker(ticker: string): boolean {
  return Object.prototype.hasOwnProperty.call(EXTERNAL_TICKERS, ticker);
}
