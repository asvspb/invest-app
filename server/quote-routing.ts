/**
 * @fileoverview Роутер тикеров минутного контура котировок: какой инструмент в
 * какой полосе опрашивается, откуда берётся живой бар и как это подписано в UI.
 * Чистый модуль (без сети и БД) — покрывается юнит-тестами целиком.
 */

export type QuoteLane = "fast" | "slow" | "daily";

/** Источник живой котировки. */
export type QuoteSource =
  | "moex_iss"
  | "moex_forts_br"
  | "binance_paxg"
  | "binance_btc"
  | "yahoo";

export interface QuoteRoute {
  ticker: string;
  lane: QuoteLane;
  source: QuoteSource;
  /** Подпись источника в UI (для прокси — что именно это за инструмент). */
  proxyLabel?: string;
  /** Символ Binance (для крипты и золота-прокси). */
  binanceSymbol?: string;
  /** Группа MOEX ISS: какой батч-запрос обслуживает тикер. */
  moexGroup?: "index" | "cets" | "tqbr" | "forts";
  /** SECID валюты на борд CETS. */
  cetsSecid?: string;
}

/**
 * Индексы MOEX: основной батч (борд SNDX) + RTSI-батч покрывают все 12.
 * MREFTR (индекс недвижимости, TR) живёт на борде RTSI.
 */
export const FAST_MOEX_INDICES = [
  "IMOEX", "RTSI", "MCFTR", "RGBI",
  "MOEXEU", "MOEXOG", "MOEXMM", "MOEXFN", "MOEXCN", "MOEXCH", "MOEXINN",
  "MREFTR",
] as const;

/** Валюты на борд CETS (второй батч). */
export const FAST_MOEX_CETS: Record<string, string> = {
  "USDRUB.CETS": "USD000UTSTOM",
  "CNYRUB.CETS": "CNYRUB_TOM",
};

/** Акции MOEX: борд TQBR (третий батч). */
export const FAST_MOEX_TQBR = [
  "SBER.TQBR", "LKOH.TQBR", "GAZP.TQBR", "NVTK.TQBR", "X5.TQBR",
] as const;

/** Медленная полоса (10 мин): бесплатного 1-мин источника нет. */
export const SLOW_TICKERS = ["dx.f", "cl.f", "hg.f", "xagusd", "xptusd"] as const;

// shortcut: Brent и золото — прокси (BR-фьючерс FORTS / PAXGUSDT), спота в минутной полосе нет → docs/tech-debt.md (TD-49)
/** Brent: прокси — фьючерс MOEX FORTS (самый ликвидный контракт BR). */
const BRENT_ROUTE: QuoteRoute = {
  ticker: "cb.f",
  lane: "fast",
  source: "moex_forts_br",
  proxyLabel: "MOEX FORTS BR-фьючерс",
  moexGroup: "forts",
};

/** Золото: прокси — PAXGUSDT (1 токен = 1 тр. унция). */
const GOLD_ROUTE: QuoteRoute = {
  ticker: "xauusd",
  lane: "fast",
  source: "binance_paxg",
  proxyLabel: "Binance PAXG (прокси спота)",
  binanceSymbol: "PAXGUSDT",
};

/** Биткоин: нативный Binance. */
const BTC_ROUTE: QuoteRoute = {
  ticker: "btc.v",
  lane: "fast",
  source: "binance_btc",
  proxyLabel: "Binance BTCUSDT",
  binanceSymbol: "BTCUSDT",
};

const SLOW_ROUTE: Record<string, QuoteRoute> = Object.fromEntries(
  SLOW_TICKERS.map((ticker) => [ticker, { ticker, lane: "slow" as const, source: "yahoo" as const }]),
);

/** Тикер акции MOEX произвольного SECID: `<SECID>.TQBR`. */
const TQBR_PATTERN = /^[A-Z0-9]{1,12}\.TQBR$/;

export function isTqbrTicker(ticker: string): boolean {
  return TQBR_PATTERN.test(ticker);
}

/**
 * Маршрут тикера: null — тикер не обслуживается минутным контуром (например,
 * ЦБ-дневные).
 */
export function resolveQuoteRoute(ticker: string): QuoteRoute | null {
  if (FAST_MOEX_INDICES.includes(ticker as (typeof FAST_MOEX_INDICES)[number])) {
    return { ticker, lane: "fast", source: "moex_iss", moexGroup: "index" };
  }
  const cetsSecid = FAST_MOEX_CETS[ticker];
  if (cetsSecid) {
    return { ticker, lane: "fast", source: "moex_iss", moexGroup: "cets", cetsSecid };
  }
  if ((FAST_MOEX_TQBR as readonly string[]).includes(ticker) || isTqbrTicker(ticker)) {
    return { ticker, lane: "fast", source: "moex_iss", moexGroup: "tqbr" };
  }
  if (ticker === BRENT_ROUTE.ticker) return { ...BRENT_ROUTE };
  if (ticker === GOLD_ROUTE.ticker) return { ...GOLD_ROUTE };
  if (ticker === BTC_ROUTE.ticker) return { ...BTC_ROUTE };
  const slow = SLOW_ROUTE[ticker];
  return slow ? { ...slow } : null;
}

/** Подпись источника в тулбаре графика (SOURCE_LABELS). */
export const QUOTE_SOURCE_LABELS: Record<QuoteSource, string> = {
  moex_iss: "MOEX ISS",
  moex_forts_br: "MOEX FORTS BR-фьючерс",
  binance_paxg: "Binance PAXG (прокси спота)",
  binance_btc: "Binance BTCUSDT",
  yahoo: "Yahoo Finance",
};
