/**
 * @fileoverview Дивиденды MOEX для Total Return «Тестера стратегий»:
 * парсер dohod.ru (HTML, свободный источник; ISS dividends.json больше не отдаёт
 * таблицу dividends) + SQLite-кеш `chart_dividends` с TTL 24 ч и stale-fallback.
 *
 * Инварианты dohod.ru: значения уже в пост-сплитовой шкале; строки-прогнозы
 * отсекаются 4-слойным фильтром; дубли даты реестра суммируются до записи.
 */

import type Database from "better-sqlite3";
import { fetchWithTimeout } from "./http";
import { isTqbrTicker } from "./chart-moex";
import type { DividendRecord } from "../src/shared/chart-total-return";

const DOHOD_BASE = "https://www.dohod.ru/ik/analytics/dividend/";
const TTL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15_000;
const UA = "Mozilla/5.0 (compatible; invest-app/1.0; +dividends)";
const PAGE_MARKER = /Все выплаты|Дивиденд \(руб\.\)|DSI/;

export interface ChartDividendsResponse {
  ticker: string;
  supported: boolean;
  dividends: DividendRecord[];
  stale: boolean;
  fetchedAt: string | null;
}

interface DividendRow { registry_close_date: string; value: number; currency: string; fetched_at: string; }

/** Последние пустые ответы (бумаги без дивидендов) — чтобы не дёргать сайт каждый раз. */
const emptyFetchedAt = new Map<string, string>();

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();
}

/** Валюта из заголовка страницы: руб. → RUB, $/USD → USD, €/EUR → EUR. */
export function detectDohodCurrency(html: string): string {
  if (/Дивиденд\s*\(руб\.\)|\(\s*руб\.\s*\)/i.test(html)) return "RUB";
  if (/Дивиденд\s*\(\s*\$|USD|Дивиденд\s*\(\s*долл/i.test(html)) return "USD";
  if (/Дивиденд\s*\(\s*€|EUR|Дивиденд\s*\(\s*евро/i.test(html)) return "EUR";
  return "RUB";
}

/** «Все выплаты» — таблица выплат; пустой массив, если таблицы нет (LENT). */
function extractAllPayoutsTable(html: string): string | null {
  const title = html.indexOf("Все выплаты");
  if (title < 0) return null;
  const start = html.indexOf("<table", title);
  if (start < 0) return null;
  const end = html.indexOf("</table>", start);
  if (end < 0) return null;
  return html.slice(start, end);
}

function parseIsoFromRu(raw: string): string | null {
  const m = /(\d{2})\.(\d{2})\.(\d{4})/.exec(raw);
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

/**
 * Парсер HTML dohod.ru → выплаты (агрегированные по дате реестра).
 * Бросает Error, если страница не похожа на страницу dohod.ru (капча/WAF/редизайн).
 */
export function parseDohodDividends(html: string, now: Date = new Date()): DividendRecord[] {
  if (!PAGE_MARKER.test(html)) throw new Error("dohod: page marker missing (captcha or redesign)");
  const table = extractAllPayoutsTable(html);
  if (table === null) return [];
  const currency = detectDohodCurrency(html);
  const todayIso = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10);
  const byDate = new Map<string, number>();
  for (const rowMatch of table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...rowMatch[1]!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => stripTags(m[1]!));
    if (cells.length < 4) continue;
    const [announce, regRaw, yearRaw, valueRaw] = cells as [string, string, string, string];
    const regIso = parseIsoFromRu(regRaw);
    if (regIso === null) continue;
    // 4-слойный фильтр прогнозов: тег «прогноз», n/a в объявлении/году, будущая дата, нечисловое значение.
    if (/прогноз/i.test(regRaw)) continue;
    if (announce.toLowerCase() === "n/a" || yearRaw.toLowerCase() === "n/a") continue;
    if (regIso > todayIso) continue;
    const value = Number(valueRaw.replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(value) || value <= 0) continue;
    byDate.set(regIso, (byDate.get(regIso) ?? 0) + value);
  }
  return [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([registryCloseDate, value]) => ({ registryCloseDate, value: Math.round(value * 1e6) / 1e6, currency }));
}

function readRows(db: Database.Database, secid: string): { rows: DividendRow[]; fetchedAt: string | null } {
  const rows = db.prepare(
    "SELECT registry_close_date, value, currency, fetched_at FROM chart_dividends WHERE secid = ? ORDER BY registry_close_date",
  ).all(secid) as DividendRow[];
  let fetchedAt: string | null = null;
  for (const r of rows) if (fetchedAt === null || r.fetched_at > fetchedAt) fetchedAt = r.fetched_at;
  return { rows, fetchedAt: fetchedAt ?? emptyFetchedAt.get(secid) ?? null };
}

function writeRows(db: Database.Database, secid: string, rows: DividendRecord[], fetchedAt: string): void {
  const del = db.prepare("DELETE FROM chart_dividends WHERE secid = ?");
  const ins = db.prepare(
    "INSERT OR REPLACE INTO chart_dividends (secid, registry_close_date, value, currency, fetched_at) VALUES (?, ?, ?, ?, ?)",
  );
  db.transaction(() => {
    del.run(secid);
    for (const r of rows) ins.run(secid, r.registryCloseDate, r.value, r.currency, fetchedAt);
  })();
}

function isFresh(fetchedAt: string | null, now: Date): boolean {
  if (fetchedAt === null) return false;
  const ts = Date.parse(fetchedAt);
  return Number.isFinite(ts) && now.getTime() - ts < TTL_MS && now.getTime() >= ts;
}

async function fetchDohodHtml(secid: string): Promise<{ status: number; html: string }> {
  const url = `${DOHOD_BASE}${encodeURIComponent(secid.toLowerCase())}`;
  const resp = await fetchWithTimeout(url, { timeoutMs: FETCH_TIMEOUT_MS, headers: { "User-Agent": UA } });
  if (resp.status === 404) return { status: 404, html: "" };
  if (!resp.ok) throw new Error(`dohod: HTTP ${resp.status}`);
  return { status: 200, html: await resp.text() };
}

/** Прочитать закешированные дивиденды бумаги (без сети) — для CLI кросс-секции. */
export function readStoredDividends(db: Database.Database, secid: string): DividendRecord[] {
  return readRows(db, secid.toUpperCase()).rows.map((r) => ({
    registryCloseDate: r.registry_close_date, value: r.value, currency: r.currency,
  }));
}

/** Публичная загрузка дивидендов по тикеру (TQBR); не-TQBR → supported: false. */
export async function loadDividends(
  db: Database.Database,
  ticker: string,
  opts: { refresh?: boolean; now?: Date } = {},
): Promise<ChartDividendsResponse> {
  if (!isTqbrTicker(ticker)) {
    return { ticker, supported: false, dividends: [], stale: false, fetchedAt: null };
  }
  const secid = ticker.split(".")[0]!.toUpperCase();
  const now = opts.now ?? new Date();
  const cached = readRows(db, secid);
  if (!opts.refresh && isFresh(cached.fetchedAt, now) && cached.rows.length > 0) {
    return {
      ticker, supported: true, stale: false, fetchedAt: cached.fetchedAt,
      dividends: cached.rows.map((r) => ({ registryCloseDate: r.registry_close_date, value: r.value, currency: r.currency })),
    };
  }
  if (!opts.refresh && cached.rows.length === 0 && isFresh(cached.fetchedAt, now)) {
    return { ticker, supported: true, dividends: [], stale: false, fetchedAt: cached.fetchedAt };
  }
  try {
    const page = await fetchDohodHtml(secid);
    const dividends = page.status === 404 ? [] : parseDohodDividends(page.html, now);
    const fetchedAt = now.toISOString();
    writeRows(db, secid, dividends, fetchedAt);
    if (dividends.length === 0) emptyFetchedAt.set(secid, fetchedAt);
    return { ticker, supported: true, dividends, stale: false, fetchedAt };
  } catch (error) {
    if (cached.rows.length > 0) {
      return {
        ticker, supported: true, stale: true, fetchedAt: cached.fetchedAt,
        dividends: cached.rows.map((r) => ({ registryCloseDate: r.registry_close_date, value: r.value, currency: r.currency })),
      };
    }
    throw error;
  }
}
