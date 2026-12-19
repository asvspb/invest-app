/**
 * @fileoverview Загрузка котировок Банка России для графика: официальный курс
 * валюты (XML_dynamic.asp), кривая бескупонной доходности ОФЗ (hd_base/zcyc_params/)
 * и история ключевой ставки (hd_base/KeyRate/).
 *
 * Хост — `cbr.ru` без `www`: он не редиректит и даёт отдельный ключ host-cooldown,
 * поэтому таймаут здесь не роняет /api/cbr-rates и /api/cbr-metals, которые ходят
 * на `www.cbr.ru`.
 */

import type Database from "better-sqlite3";
import { fetchWithTimeout } from "./http";
import {
  buildDateChunks,
  parseCbrDynamicXml,
  parseCbrKeyRateHtml,
  parseCbrZcycHtml,
} from "./chart-cbr-parse";
import { readDailyCandles, readFeedMeta, readLastTradeDate, writeDailyCandles, writeFeedMeta } from "./chart-store";
import type { DailyCandle } from "../src/shared/candles-aggregate";

const CBR_HOST = "https://cbr.ru";
const CBR_FX_URL = `${CBR_HOST}/scripts/XML_dynamic.asp`;
const CBR_ZCYC_URL = `${CBR_HOST}/hd_base/zcyc_params/`;
const CBR_KEY_RATE_URL = `${CBR_HOST}/hd_base/KeyRate/`;
/** Таймаут больше стандартного: ЦБ отдаёт большие диапазоны медленно. */
const CBR_FETCH_TIMEOUT_MS = 10_000;
/** Длина чанка КБД: 180 дней ≈ 2,5 с, 5+ лет одним запросом — таймаут. */
export const CBR_ZCYC_CHUNK_DAYS = 180;
/** Параллельных запросов к ЦБ: больше — нагрузка на их сервис. */
const CBR_ZCYC_CONCURRENCY = 2;
/** Глубина первичной загрузки КБД, дней (3 года ≈ 6 чанков). */
// shortcut: первичная глубина КБД ограничена 3 годами из-за медленных ответов ЦБ → docs/tech-debt.md (TD-48)
export const CBR_ZCYC_BACKFILL_DAYS = 1095;
/** Целевая глубина КБД при фоновой догрузке, дней (6+ лет). */
export const CBR_ZCYC_HISTORY_DAYS = 2200;

export const CBR_FX_SOURCE = "cbr";
export const CBR_ZCYC_SOURCE = "cbr_zcyc";
export const CBR_KEY_RATE_SOURCE = "cbr_keyrate";
/** Тикер истории ключевой ставки ЦБ в реестре «Графика». */
export const CBR_KEY_RATE_TICKER = "KEYRATE";
/** Начало истории ключевой ставки в таблице ЦБ (ставка введена 13.09.2013). */
export const CBR_KEY_RATE_START = "2013-09-13";

/** Тикер ЦБ → код валюты в XML_dynamic.asp (R01235 — доллар США). */
export const CBR_FX_TICKERS: Record<string, string> = { "USDRUB.CBR": "R01235" };
/** Тикер КБД → срок в таблице кривой (лет). */
export const CBR_ZCYC_TICKERS: Record<string, string> = {
  RU01Y: "1",
  RU02Y: "2",
  RU03Y: "3",
  RU05Y: "5",
  RU10Y: "10",
};

export function isCbrFxTicker(ticker: string): boolean {
  return Object.prototype.hasOwnProperty.call(CBR_FX_TICKERS, ticker);
}

export function isCbrZcycTicker(ticker: string): boolean {
  return Object.prototype.hasOwnProperty.call(CBR_ZCYC_TICKERS, ticker);
}

export function isCbrKeyRateTicker(ticker: string): boolean {
  return ticker === CBR_KEY_RATE_TICKER;
}

export function isCbrChartTicker(ticker: string): boolean {
  return isCbrFxTicker(ticker) || isCbrZcycTicker(ticker) || isCbrKeyRateTicker(ticker);
}

/** Дата в формате ЦБ (dd/mm/yyyy) для XML_dynamic.asp. */
function cbrSlashDate(iso: string): string {
  const [yyyy, mm, dd] = iso.split("-");
  return `${dd}/${mm}/${yyyy}`;
}

/** Дата в формате ЦБ (dd.mm.yyyy) для hd_base/zcyc_params/. */
function cbrDotDate(iso: string): string {
  const [yyyy, mm, dd] = iso.split("-");
  return `${dd}.${mm}.${yyyy}`;
}

/** Официальный курс валюты ЦБ: один запрос на весь диапазон (за 6 лет — 0,9 с). */
export async function fetchCbrFxDaily(
  ticker: string,
  from: string,
): Promise<DailyCandle[]> {
  const code = CBR_FX_TICKERS[ticker];
  if (!code) throw new Error(`unknown CBR fx ticker ${ticker}`);
  const till = new Date().toISOString().slice(0, 10);
  const url = `${CBR_FX_URL}?VAL_NM_RQ=${code}`
    + `&date_req1=${cbrSlashDate(from)}&date_req2=${cbrSlashDate(till)}`;
  const resp = await fetchWithTimeout(url, { timeoutMs: CBR_FETCH_TIMEOUT_MS, retries: 1 });
  if (!resp.ok) throw new Error(`cbr fx HTTP ${resp.status}`);
  const candles = parseCbrDynamicXml(await resp.text());
  if (candles.length === 0) throw new Error("cbr fx: empty series");
  return candles;
}

/** История ключевой ставки ЦБ: одна страница hd_base/KeyRate/ на весь диапазон. */
export async function fetchCbrKeyRateDaily(ticker: string, from: string): Promise<DailyCandle[]> {
  if (!isCbrKeyRateTicker(ticker)) throw new Error(`unknown CBR key rate ticker ${ticker}`);
  const till = new Date().toISOString().slice(0, 10);
  const url = `${CBR_KEY_RATE_URL}?UniDbQuery.Posted=True`
    + `&UniDbQuery.From=${cbrDotDate(from)}&UniDbQuery.To=${cbrDotDate(till)}`;
  const resp = await fetchWithTimeout(url, { timeoutMs: CBR_FETCH_TIMEOUT_MS, retries: 1 });
  if (!resp.ok) throw new Error(`cbr keyrate HTTP ${resp.status}`);
  const candles = parseCbrKeyRateHtml(await resp.text());
  if (candles.length === 0) throw new Error("cbr keyrate: empty series");
  return candles;
}

/** Все пять сроков КБД за один диапазон: ЦБ отдаёт их в одной таблице. */
export async function fetchCbrZcycRange(
  from: string,
  till: string,
): Promise<Record<string, DailyCandle[]>> {
  const url = `${CBR_ZCYC_URL}?UniDbQuery.Posted=True`
    + `&UniDbQuery.From=${cbrDotDate(from)}&UniDbQuery.To=${cbrDotDate(till)}`;
  const resp = await fetchWithTimeout(url, { timeoutMs: CBR_FETCH_TIMEOUT_MS, retries: 1 });
  if (!resp.ok) throw new Error(`cbr zcyc HTTP ${resp.status}`);
  return parseCbrZcycHtml(await resp.text());
}

/** Склейка чанков КБД в один ряд по каждому сроку. */
function mergeChunks(
  parts: Array<Record<string, DailyCandle[]>>,
): Record<string, DailyCandle[]> {
  const merged = new Map<string, Map<string, DailyCandle>>();
  for (const part of parts) {
    for (const [tenor, candles] of Object.entries(part)) {
      const bucket = merged.get(tenor) ?? new Map<string, DailyCandle>();
      for (const candle of candles) bucket.set(candle.date, candle);
      merged.set(tenor, bucket);
    }
  }
  const result: Record<string, DailyCandle[]> = {};
  for (const [tenor, bucket] of merged) {
    result[tenor] = [...bucket.values()].sort((a, b) => a.date.localeCompare(b.date));
  }
  return result;
}

/**
 * КБД за период: диапазон режется на чанки по 180 дней, чанки берутся пачками.
 * Любой упавший чанк — ошибка: рваную историю с дырой посередине писать нельзя.
 */
export async function fetchCbrZcycAll(
  from: string,
  till: string,
): Promise<Record<string, DailyCandle[]>> {
  const chunks = buildDateChunks(from, till, CBR_ZCYC_CHUNK_DAYS);
  if (chunks.length === 0) throw new Error("cbr zcyc: empty range");
  const parts: Array<Record<string, DailyCandle[]>> = [];
  for (let i = 0; i < chunks.length; i += CBR_ZCYC_CONCURRENCY) {
    const batch = chunks.slice(i, i + CBR_ZCYC_CONCURRENCY);
    const fetched = await Promise.all(
      batch.map((chunk) => fetchCbrZcycRange(chunk.from, chunk.till)),
    );
    parts.push(...fetched);
  }
  return mergeChunks(parts);
}

/**
 * Пакетная запись всех сроков КБД в SQLite: один запрос к ЦБ — все пять тикеров.
 *
 * Метаданные пишутся по всем пяти: следующий запрос к соседнему сроку отдаётся
 * из кеша без новой сети. `last_trade_date` берётся максимумом из хранилища и
 * нового чанка — чанк догрузки старее хвоста и не должен «откатывать» дату.
 */
export function writeCbrZcycBatch(
  db: Database.Database,
  all: Record<string, DailyCandle[]>,
  historyComplete: boolean,
): number {
  let written = 0;
  const now = new Date().toISOString();
  for (const [ticker, tenor] of Object.entries(CBR_ZCYC_TICKERS)) {
    const candles = all[tenor];
    if (!candles || candles.length === 0) continue;
    written += writeDailyCandles(db, ticker, CBR_ZCYC_SOURCE, candles);
    const storedLast = readLastTradeDate(db, ticker);
    const chunkLast = candles[candles.length - 1]?.date ?? null;
    const lastDate = storedLast && chunkLast && storedLast > chunkLast ? storedLast : chunkLast ?? storedLast;
    const previousComplete = readFeedMeta(db, ticker)?.history_complete === 1;
    writeFeedMeta(db, ticker, CBR_ZCYC_SOURCE, lastDate, "ok", now, historyComplete || previousComplete);
  }
  return written;
}

/**
 * Ряд КБД для ленты: один запрос к ЦБ отдаёт все пять сроков, поэтому пишем их
 * все сразу — остальные четыре тикера потом отдаются из кеша без новой сети.
 *
 * Запись делается здесь, а не в ленте: повторная запись того же тикера переписала
 * бы весь ряд целиком (1000+ строк) ради хвоста из нескольких дней.
 * `alreadyWritten` говорит ленте: в БД уже записано, дочитай и отдай.
 */
export async function fetchCbrZcycForFeed(
  db: Database.Database,
  ticker: string,
  from: string,
): Promise<{ candles: DailyCandle[]; source: string; alreadyWritten: boolean }> {
  const till = new Date().toISOString().slice(0, 10);
  const all = await fetchCbrZcycAll(from, till);
  const tenor = CBR_ZCYC_TICKERS[ticker];
  const fresh = tenor ? all[tenor] : undefined;
  if (fresh && fresh.length > 0) writeCbrZcycBatch(db, all, false);
  // Ничего нового — это не ошибка провайдера: в БД уже лежит весь ряд.
  if (readDailyCandles(db, ticker).length === 0) throw new Error("cbr zcyc: empty series");
  return { candles: fresh ?? [], source: CBR_ZCYC_SOURCE, alreadyWritten: true };
}
