/**
 * @fileoverview MOEX ISS daily candles for the chart feed: indices (IMOEX, RGBI,
 * RTSI, MCFTR), currency pairs (board CETS) and TQBR shares. Incremental — the
 * ISS history query starts at the stored last trade date.
 */

import { fetchWithTimeout, isRecord } from "./http";
import type { DailyCandle } from "../src/shared/candles-aggregate";

export const MOEX_INDEX_TICKERS = [
  "IMOEX", "RGBI", "RTSI", "MCFTR",
  // Индекс ОФЗ полной доходности 1–3 г. (TR): плоские бары O=H=L=C, борд RTSI;
  // нога SYN:EQ_BOND_TR (Этап M1).
  "RUGBITR3Y",
  // Секторные индексы (ICS): только живые — MOEXTL не публикуется с 2026-03,
  // тикера MOEXIN в ISS нет (промышленность индексом не считается).
  "MOEXEU", "MOEXIT", "MOEXOG", "MOEXMM", "MOEXFN", "MOEXCN", "MOEXCH", "MOEXINN",
  // Индекс недвижимости (TR): плоские бары O=H=L=C, борд RTSI.
  "MREFTR",
  // Ставка денежного рынка RUSFAR (ставка о/н по репо с НКЦ, % годовых):
  // в ISS лежит на том же борде index, что и индексы; история — с 2018.
  "RUSFAR",
] as const;
export type MoexIndexTicker = (typeof MOEX_INDEX_TICKERS)[number];

/**
 * Валютные пары MOEX: тикер → SECID и борд.
 * Борд CETS отдаёт строго одну строку на дату (без борда ISS смешивает CETS/CNGD/LICU).
 */
export const MOEX_FX_TICKERS: Record<string, { secid: string; board: string }> = {
  "USDRUB.CETS": { secid: "USD000UTSTOM", board: "CETS" },
  "CNYRUB.CETS": { secid: "CNYRUB_TOM", board: "CETS" },
};

/** TQBR shares: ticker format `<SECID>.TQBR`, e.g. `SBER.TQBR`. */
export const TQBR_BOARD = "TQBR";
const SECID_PATTERN = /^[A-Z0-9]{1,12}$/;

const ISS_HISTORY = "http://iss.moex.com/iss/history";
/** Самая ранняя история индексов в ISS: IMOEX с 1997-09-22 (до 2002-11 — только CLOSE). */
export const MOEX_INDEX_HISTORY_START = "1997-01-01";
const PAGE_SIZE = 100;
/** Предохранитель пагинации: 160 страниц ≈ 16 000 торговых дней (60+ лет). */
const MAX_PAGES = 160;
const MS_PER_DAY = 86_400_000;
const HISTORY_COLUMNS = "TRADEDATE,OPEN,HIGH,LOW,CLOSE,VOLUME";

export function isMoexIndexTicker(ticker: string): ticker is MoexIndexTicker {
  return (MOEX_INDEX_TICKERS as readonly string[]).includes(ticker);
}

export function isMoexFxTicker(ticker: string): boolean {
  return Object.prototype.hasOwnProperty.call(MOEX_FX_TICKERS, ticker);
}

export function isTqbrTicker(ticker: string): boolean {
  const [secid, board] = ticker.split(".");
  return board === TQBR_BOARD && !!secid && SECID_PATTERN.test(secid);
}

function historyUrl(ticker: string, from: string, till: string, start: number): string {
  const path = isMoexIndexTicker(ticker)
    ? `${ISS_HISTORY}/engines/stock/markets/index/securities/${ticker}.json`
    : isMoexFxTicker(ticker)
      ? fxHistoryPath(ticker)
      : `${ISS_HISTORY}/engines/stock/markets/shares/boards/${TQBR_BOARD}/securities/${ticker.split(".")[0]}.json`;
  return `${path}?from=${from}&till=${till}`
    + `&history.columns=${HISTORY_COLUMNS}&iss.meta=off&start=${start}`;
}

function fxHistoryPath(ticker: string): string {
  const spec = MOEX_FX_TICKERS[ticker];
  if (!spec) throw new Error(`unknown MOEX fx ticker ${ticker}`);
  return `${ISS_HISTORY}/engines/currency/markets/selt/boards/${spec.board}/securities/${spec.secid}.json`;
}

export interface IssHistoryPage {
  /** Разобранные свечи: нулевые и битые строки отброшены, даты уникальны. */
  candles: DailyCandle[];
  /** Число строк в ответе ISS — по нему решается «есть ли ещё страницы». */
  rawCount: number;
}

/**
 * Разбор одной страницы ISS history.
 *
 * `rawCount` обязателен отдельно от числа свечей: страница может целиком состоять
 * из нулевых баров (санкционный период USD000UTSTOM 2024–2026), и пагинация
 * по `candles.length` оборвалась бы на середине истории.
 */
export function parseIssHistoryPage(raw: unknown): IssHistoryPage {
  if (!isRecord(raw) || !isRecord(raw.history)) return { candles: [], rawCount: 0 };
  const { columns, data } = raw.history;
  if (!Array.isArray(columns) || !Array.isArray(data)) return { candles: [], rawCount: 0 };
  const idx = {
    date: columns.indexOf("TRADEDATE"),
    open: columns.indexOf("OPEN"),
    high: columns.indexOf("HIGH"),
    low: columns.indexOf("LOW"),
    close: columns.indexOf("CLOSE"),
    volume: columns.indexOf("VOLUME"),
  };
  if (idx.date < 0 || idx.open < 0 || idx.high < 0 || idx.low < 0 || idx.close < 0) {
    return { candles: [], rawCount: data.length };
  }
  const byDate = new Map<string, DailyCandle>();
  for (const row of data) {
    if (!Array.isArray(row)) continue;
    const date = row[idx.date];
    if (typeof date !== "string") continue;
    const open = row[idx.open];
    const high = row[idx.high];
    const low = row[idx.low];
    const close = row[idx.close];
    if (typeof close !== "number" || !Number.isFinite(close)) continue;
    const hasOhlc = [open, high, low].every((v) => typeof v === "number" && Number.isFinite(v));
    // До 2002-11 индексы MOEX в ISS отдают только CLOSE (OPEN/HIGH/LOW = null):
    // это дневное закрытие ⇒ плоский бар O=H=L=C (как у TR-индексов в секторах).
    const closeOnly = open == null && high == null && low == null;
    if (!hasOhlc && !closeOnly) continue;
    const o = hasOhlc ? (open as number) : close;
    const h = hasOhlc ? (high as number) : close;
    const l = hasOhlc ? (low as number) : close;
    // Нулевые бары (санкционный период) и отрицательные значения — не котировки.
    if (o <= 0 || h <= 0 || l <= 0 || close <= 0) continue;
    const candle: DailyCandle = {
      date,
      open: o,
      high: Math.max(o, h, l, close),
      low: Math.min(o, h, l, close),
      close,
    };
    const volume = idx.volume >= 0 ? row[idx.volume] : undefined;
    if (typeof volume === "number" && Number.isFinite(volume) && volume >= 0) candle.volume = volume;
    const prev = byDate.get(date);
    // Дубль даты: оставляем бар с большим объёмом (у валют объёма нет — первый).
    if (!prev || (candle.volume !== undefined && (prev.volume === undefined || candle.volume > prev.volume))) {
      byDate.set(date, candle);
    }
  }
  return { candles: [...byDate.values()], rawCount: data.length };
}

/** Parse one ISS history page into candles (VOLUME may be null → undefined). */
export function parseIssHistory(raw: unknown): DailyCandle[] {
  return parseIssHistoryPage(raw).candles;
}

/** First day to request: the day after the stored last trade date. */
export function incrementalFrom(lastTradeDate: string | null, fallbackDays: number): string {
  if (!lastTradeDate) {
    return new Date(Date.now() - fallbackDays * MS_PER_DAY).toISOString().slice(0, 10);
  }
  const parsed = Date.parse(`${lastTradeDate}T00:00:00Z`);
  if (Number.isNaN(parsed)) {
    return new Date(Date.now() - fallbackDays * MS_PER_DAY).toISOString().slice(0, 10);
  }
  return new Date(parsed + MS_PER_DAY).toISOString().slice(0, 10);
}

/** Daily candles from MOEX ISS, paginated, starting at `from`. */
export async function fetchMoexDaily(
  ticker: string,
  from: string,
): Promise<DailyCandle[]> {
  const till = new Date().toISOString().slice(0, 10);
  const byDate = new Map<string, DailyCandle>();
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const url = historyUrl(ticker, from, till, pageIndex * PAGE_SIZE);
    const resp = await fetchWithTimeout(url);
    if (!resp.ok) throw new Error(`MOEX ISS HTTP ${resp.status}`);
    const page = parseIssHistoryPage(await resp.json());
    for (const candle of page.candles) byDate.set(candle.date, candle);
    // Выход — по сырому числу строк, а не по числу разобранных свечей.
    if (page.rawCount < PAGE_SIZE) break;
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}
