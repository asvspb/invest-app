/**
 * @fileoverview Лёгкие фетчеры «текущего бара» для минутного контура котировок.
 * Только бесплатные источники: MOEX ISS (публичный API биржи) и Binance public
 * (CDN без ключа). Медленная полоса (10 мин) переиспользует цепочку внешних
 * провайдеров с суточными капами.
 */

import { fetchWithTimeout, isHostCoolingDown } from "./http";
import { parseIssMarketData, type IssRow } from "./quote-iss-parse";
import { resolveFrontBrSecid } from "./external-candles-providers";
import {
  FAST_MOEX_CETS,
  FAST_MOEX_INDICES,
  FAST_MOEX_TQBR,
  type QuoteRoute,
} from "./quote-routing";
import type { DailyCandle } from "../src/shared/candles-aggregate";

/** Живой бар: одно значение (или OHLC) на текущую дату. */
export interface QuoteBar {
  ticker: string;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  source: string;
  proxyLabel?: string;
  lane: "fast" | "slow" | "daily";
  updatedAt: string;
  stale: boolean;
}

/** Суточные капы провайдеров: сбрасываются в начале нового UTC-дня. */
export const DAILY_QUOTA_CAPS = { twelvedata: 750, fmp: 220 } as const;

type QuotaName = keyof typeof DAILY_QUOTA_CAPS;

const quotaUsage: Record<QuotaName, { day: string; count: number }> = {
  twelvedata: { day: "", count: 0 },
  fmp: { day: "", count: 0 },
};

/** Счётчик расхода суточной квоты провайдера; false — лимит исчерпан. */
export function consumeQuota(name: QuotaName, now: Date = new Date()): boolean {
  const day = now.toISOString().slice(0, 10);
  const usage = quotaUsage[name];
  if (usage.day !== day) {
    usage.day = day;
    usage.count = 0;
  }
  if (usage.count >= DAILY_QUOTA_CAPS[name]) return false;
  usage.count += 1;
  return true;
}

/** Текущий расход квоты (для тестов и логов). */
export function quotaCount(name: QuotaName): number {
  return quotaUsage[name].count;
}

/** Сброс расхода квоты (тесты). */
export function resetQuotaUsage(): void {
  for (const usage of Object.values(quotaUsage)) {
    usage.day = "";
    usage.count = 0;
  }
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

async function fetchIssMarketData(url: string): Promise<IssRow[]> {
  if (isHostCoolingDown(url)) throw new Error("iss: host cooling down");
  const resp = await fetchWithTimeout(url);
  if (!resp.ok) throw new Error(`iss: HTTP ${resp.status}`);
  return parseIssMarketData(await resp.json());
}

/** Батч индексов MOEX: 11 секций в одном запросе. */
export async function fetchMoexIndexQuotes(): Promise<Map<string, IssRow>> {
  const url = "http://iss.moex.com/iss/engines/stock/markets/index/boards/SNDX/securities.json"
    + "?iss.meta=off&iss.only=marketdata"
    + "&marketdata.columns=SECID,LAST,CURRENTVALUE,OPENVALUE,HIGH,LOW,TRADEDATE";
  const rows = await fetchIssMarketData(url);
  const map = new Map<string, IssRow>();
  for (const row of rows) {
    // Основные и секторные индексы лежат в SNDX; RTSI (второй батч) добавит сам RTSI.
    if ((FAST_MOEX_INDICES as readonly string[]).includes(row.secid)) map.set(row.secid, row);
  }
  return map;
}

/** Индекс RTSI (борд RTSI) — секторные приходят из SNDX, этого не хватает там. */
export async function fetchMoexSectorQuotes(): Promise<Map<string, IssRow>> {
  const url = "http://iss.moex.com/iss/engines/stock/markets/index/boards/RTSI/securities.json"
    + "?iss.meta=off&iss.only=marketdata"
    + "&marketdata.columns=SECID,LAST,CURRENTVALUE,OPENVALUE,HIGH,LOW,TRADEDATE";
  const rows = await fetchIssMarketData(url);
  const map = new Map<string, IssRow>();
  for (const row of rows) {
    if ((FAST_MOEX_INDICES as readonly string[]).includes(row.secid)) map.set(row.secid, row);
  }
  return map;
}

/** Батч валют CETS (борд отдаёт OPEN и SYSTIME, но не OPENVALUE/TRADEDATE). */
export async function fetchMoexCetsQuotes(): Promise<Map<string, IssRow>> {
  const url = "http://iss.moex.com/iss/engines/currency/markets/selt/boards/CETS/securities.json"
    + "?iss.meta=off&iss.only=marketdata"
    + "&marketdata.columns=SECID,LAST,OPEN,HIGH,LOW,SYSTIME";
  const rows = await fetchIssMarketData(url);
  const map = new Map<string, IssRow>();
  for (const [ticker, secid] of Object.entries(FAST_MOEX_CETS)) {
    const row = rows.find((r) => r.secid === secid);
    if (row) map.set(ticker, row);
  }
  return map;
}

/** Батч акций TQBR (базовые + произвольные активные SECID). */
export async function fetchMoexTqbrQuotes(extra: string[] = []): Promise<Map<string, IssRow>> {
  const secids = [...FAST_MOEX_TQBR, ...extra].map((t) => t.split(".")[0] ?? "");
  const url = "http://iss.moex.com/iss/engines/stock/markets/shares/boards/TQBR/securities.json"
    + "?iss.meta=off&iss.only=marketdata"
    + `&marketdata.columns=SECID,LAST,OPEN,HIGH,LOW,SYSTIME`
    + (secids.length ? `&securities=${secids.join(",")}` : "");
  const rows = await fetchIssMarketData(url);
  const map = new Map<string, IssRow>();
  for (const row of rows) map.set(`${row.secid}.TQBR`, row);
  return map;
}

/** TTL кеша фронтового BR-контракта: контракт живёт дольше, но часовой кеш
 *  сэкономит одну выкачку таблицы RFUD в минуту. */
const BR_SECID_TTL_MS = 6 * 60 * 60_000;
let brSecidCache: { secid: string; expiresAt: number } | null = null;

/** Сброс кеша фронтового BR-контракта (тесты). */
export function resetBrSecidCache(): void {
  brSecidCache = null;
}

/** Фронтовый BR-контракт с кешем на 6 ч (выкачка всей таблицы RFUD дорога). */
async function frontBrSecid(now: number): Promise<string> {
  if (brSecidCache && brSecidCache.expiresAt > now) return brSecidCache.secid;
  const secid = await resolveFrontBrSecid();
  brSecidCache = { secid, expiresAt: now + BR_SECID_TTL_MS };
  return secid;
}

/** Живой бар фронтового BR-фьючерса (прокси Brent). */
export async function fetchMoexFortsBrQuote(now: Date = new Date()): Promise<IssRow | null> {
  const secid = await frontBrSecid(now.getTime());
  const url = "http://iss.moex.com/iss/engines/futures/markets/forts/boards/RFUD/securities.json"
    + "?iss.meta=off&iss.only=marketdata"
    + `&marketdata.columns=SECID,LAST,OPEN,HIGH,LOW,TRADEDATE,SYSTIME&securities=${secid}`;
  const rows = await fetchIssMarketData(url);
  return rows.find((r) => r.secid === secid) ?? null;
}

/** Дневной бар Binance (PAXGUSDT/BTCUSDT) из публичного CDN — без ключа. */
export async function fetchBinanceDailyQuote(symbol: string): Promise<DailyCandle | null> {
  const url = `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(symbol)}`
    + "&interval=1d&limit=2";
  if (isHostCoolingDown(url)) throw new Error("binance: host cooling down");
  const resp = await fetchWithTimeout(url);
  if (!resp.ok) throw new Error(`binance: HTTP ${resp.status}`);
  const raw = (await resp.json()) as unknown;
  if (!Array.isArray(raw) || raw.length === 0) throw new Error("binance: no rows");
  const row = raw.at(-1);
  if (!Array.isArray(row)) throw new Error("binance: bad row");
  const [time, open, high, low, close, volume] = row as unknown[];
  const date = typeof time === "number" ? new Date(time).toISOString().slice(0, 10) : "";
  // Binance отдаёт цены строками.
  const o = num(Number(open)), h = num(Number(high)), l = num(Number(low)), c = num(Number(close));
  if (!date || o === null || h === null || l === null || c === null) return null;
  const candle: DailyCandle = { date, open: o, high: h, low: l, close: c };
  const v = num(Number(volume));
  if (v !== null) candle.volume = v;
  return candle;
}

/**
 * Живой бар из строки ISS marketdata → QuoteBar.
 * Без даты торгового дня бар не принимается: иначе в выходные штампуется
 * пятничное закрытие под датой «сегодня» и дорисовывается несуществующая
 * свеча выходного дня.
 */
export function quoteFromIssRow(row: IssRow, route: QuoteRoute, now: Date): QuoteBar | null {
  const close = row.last;
  if (close === null || close <= 0) return null;
  if (!row.date) return null;
  const open = row.open ?? close;
  const high = row.high ?? Math.max(open, close);
  const low = row.low ?? Math.min(open, close);
  return {
    ticker: route.ticker,
    date: row.date,
    open,
    high: Math.max(high, open, close),
    low: Math.min(low, open, close),
    close,
    ...(row.volume !== undefined ? { volume: row.volume } : {}),
    source: route.source,
    ...(route.proxyLabel ? { proxyLabel: route.proxyLabel } : {}),
    lane: route.lane,
    updatedAt: now.toISOString(),
    stale: false,
  };
}

/** Живой бар из дневной свечи (Binance/медленная полоса) → QuoteBar. */
export function quoteFromCandle(candle: DailyCandle, route: QuoteRoute, now: Date): QuoteBar {
  return {
    ticker: route.ticker,
    date: candle.date,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    // Объём не переносим: у Binance он в BTC, у внешнего дневного источника
    // (тингo) — в своей шкале. Подмена ломает ряд (см. quote-merge.ts).
    source: route.source,
    ...(route.proxyLabel ? { proxyLabel: route.proxyLabel } : {}),
    lane: route.lane,
    updatedAt: now.toISOString(),
    stale: false,
  };
}
