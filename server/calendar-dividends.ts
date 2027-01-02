/**
 * @fileoverview Источник P2 «Дивиденды watchlist»: HTML `dohod.ru/ik/analytics/dividend/<secid>`.
 * ISS `dividends.json` больше не отдаёт таблицу `dividends` (ключи ['description','boards']).
 * HTML-парсинг — shortcut: TD-80 → docs/tech-debt.md; guard: нет таблицы «Все выплаты»
 * или 0 строк → Error, кеш не перезаписывается. Concurrency ≤ 3, пауза 250 мс.
 */

import { fetchWithTimeout } from "./http";
import { dividendExDate } from "./calendar-iss";
import type { CalendarEvent } from "../src/shared/calendar-types";

const DOHOD_URL = (secid: string): string => `https://www.dohod.ru/ik/analytics/dividend/${secid}`;
const DOHOD_TIMEOUT_MS = 15_000;
const GUARD_MARKER = "Все выплаты";
const BATCH_CONCURRENCY = 3;
const BATCH_PAUSE_MS = 250;
const FORECAST_MARKER = "(прогноз)";

interface DohodRow {
  registryCloseDate: string; // dd.mm.yyyy — дата закрытия реестра
  amount: string;            // '45.2' | 'n/a'
  forecast: boolean;
}

function stripTags(raw: string): string {
  return raw.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

/** Строка таблицы выплат: дата закрытия реестра = последняя дата строки (после даты объявления). */
function parseRow(row: string): DohodRow | null {
  const dates = [...row.matchAll(/(\d{2}\.\d{2}\.\d{4})/g)].map((m) => m[1]!);
  if (dates.length === 0) return null;
  const amountMatch = /(?:^|\s)(\d+(?:[.,]\d+)?)\s*(?:₽|RUB|руб)/i.exec(stripTags(row));
  const forecast = row.includes(FORECAST_MARKER) || /n\/a/i.test(row);
  return {
    registryCloseDate: dates[dates.length - 1]!,
    amount: amountMatch?.[1] ?? "n/a",
    forecast,
  };
}

const ddmmYyyyToIso = (raw: string): string => {
  const [dd, mm, yyyy] = raw.split(".");
  return `${yyyy}-${mm!.padStart(2, "0")}-${dd!.padStart(2, "0")}`;
};

// shortcut: HTML-парсинг dohod.ru (ISS dividends.json без таблицы) → docs/tech-debt.md TD-80
/**
 * Чистый парсер дивидендного календаря (кейс C5): подтверждённые выплаты → actual,
 * «(прогноз)»/«n/a» → unconfirmed + forecast; событие `dividend_ex` на T−1
 * от закрытия реестра с `recordDate` = дата реестра (§3.3 п.2).
 */
export function parseDohodCalendarDividends(
  html: string,
  secid: string,
  holidays: readonly string[],
): CalendarEvent[] {
  if (!html.includes(GUARD_MARKER)) {
    throw new Error(`dohod ${secid}: guard marker '${GUARD_MARKER}' not found (вёрстка/WAF?)`);
  }
  const rows = html
    .split("<tr")
    .slice(1)
    .map(parseRow)
    .filter((row): row is DohodRow => row !== null);
  if (rows.length === 0) {
    throw new Error(`dohod ${secid}: 0 dividend rows parsed — cache not overwritten`);
  }
  const seen = new Set<string>();
  const events: CalendarEvent[] = [];
  for (const row of rows) {
    const recordDate = ddmmYyyyToIso(row.registryCloseDate);
    if (seen.has(recordDate)) continue;
    seen.add(recordDate);
    const exDate = dividendExDate(recordDate, holidays);
    const amount = row.forecast && row.amount === "n/a" ? null : row.amount;
    events.push({
      id: `div:${secid}:ex:${exDate}`,
      date: exDate,
      timeMsk: null,
      timezone: "Europe/Moscow",
      type: "dividend_ex",
      category: "dividends",
      importance: "high",
      status: "planned",
      unconfirmed: row.forecast,
      movedFromDate: null,
      title: `Дивиденд ${secid}`,
      details: amount === null
        ? `Последний день с дивидендом (T−1 от реестра ${row.registryCloseDate}), размер неизвестен`
        : `Последний день с дивидендом (T−1 от реестра ${row.registryCloseDate}), размер ${amount} ₽`,
      tickers: [secid],
      sectors: [],
      impactRules: [],
      sourceKind: "dohod",
      sourceName: "dohod.ru · дивиденды",
      sourceUrl: DOHOD_URL(secid),
      forecast: row.forecast && amount !== null ? `${amount} RUB` : null,
      actual: !row.forecast && amount !== null ? `${amount} RUB` : null,
      previous: null,
      recordDate,
    });
  }
  return events;
}

/** Загрузка одного тикера; ошибка/пустая таблица — наверх (SWR решает). */
export async function fetchDohodDividendEvents(
  secid: string,
  holidays: readonly string[],
): Promise<CalendarEvent[]> {
  const response = await fetchWithTimeout(DOHOD_URL(secid), { timeoutMs: DOHOD_TIMEOUT_MS });
  if (!response.ok) throw new Error(`dohod ${secid} HTTP ${response.status}`);
  const html = await response.text();
  return parseDohodCalendarDividends(html, secid, holidays);
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Батч-синк watchlist с concurrency ≤ 3 и паузой 250 мс (§5).
 * Ошибки отдельных тикеров не роняют батч — возвращаются пары {secid, events|error}.
 */
export async function fetchWatchlistDividends(
  secids: readonly string[],
  holidays: readonly string[],
): Promise<Array<{ secid: string; events: CalendarEvent[]; error: string | null }>> {
  const results: Array<{ secid: string; events: CalendarEvent[]; error: string | null }> = [];
  for (let i = 0; i < secids.length; i += BATCH_CONCURRENCY) {
    const batch = secids.slice(i, i + BATCH_CONCURRENCY);
    const settled = await Promise.all(batch.map(async (secid) => {
      try {
        return { secid, events: await fetchDohodDividendEvents(secid, holidays), error: null };
      } catch (err) {
        return { secid, events: [], error: (err as Error).message };
      }
    }));
    results.push(...settled);
    if (i + BATCH_CONCURRENCY < secids.length) await delay(BATCH_PAUSE_MS);
  }
  return results;
}

export const DOHOD_WATCHLIST_BATCH = { concurrency: BATCH_CONCURRENCY, pauseMs: BATCH_PAUSE_MS };
