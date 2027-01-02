/**
 * @fileoverview Источник P1 «Заседания ЦБ (КС) и публикации»: HTML `cbr.ru/dkp/cal_mp/`.
 * HTML-парсинг — shortcut: TD-79 → docs/tech-debt.md (вёрстка не API; strict guard-маркер:
 * без `calendar-main-events` или с 0 событий парсер бросает ошибку и кеш не портится).
 */

import { fetchWithTimeout } from "./http";
import type { CalendarEvent, CalendarImportance } from "../src/shared/calendar-types";

export const CBR_CAL_MP_URL = "https://www.cbr.ru/dkp/cal_mp/";
const CBR_TIMEOUT_MS = 15_000;
const GUARD_MARKER = "calendar-main-events";
const BLOCK_MARKER = "main-events_day";
/** Решения по ставке и «Резюме» публикуются в 13:30 МСК (§2 P1). */
const PUBLICATION_TIME_MSK = "13:30";

interface CbrDayBlock {
  date: string; // '12.02'
  title: string;
  important: boolean;
}

function stripTags(raw: string): string {
  return raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

/** Разбор одного блока `main-events_day`: дата dd.mm, заголовок, маркер `icon-important`. */
function parseDayBlock(block: string): CbrDayBlock | null {
  const dateMatch = /(\d{2}\.\d{2})/.exec(block);
  if (!dateMatch) return null;
  const titleMatch = /class="(?:title|info)"[^>]*>([\s\S]*?)<\//.exec(block);
  const title = stripTags(titleMatch?.[1] ?? "");
  if (title === "") return null;
  return { date: dateMatch[1]!, title, important: block.includes("icon-important") };
}

/** Guard-маркер + блоки дат; пустой результат = изменённая вёрстка/WAF → Error. */
// shortcut: HTML-парсинг cal_mp (нет API ЦБ) → docs/tech-debt.md TD-79
function parseDayBlocks(html: string): CbrDayBlock[] {
  if (!html.includes(GUARD_MARKER)) {
    throw new Error("cbr cal_mp: guard marker 'calendar-main-events' not found (WAF/вёрстка?)");
  }
  const blocks = html
    .split(BLOCK_MARKER)
    .slice(1)
    .map(parseDayBlock)
    .filter((b): b is CbrDayBlock => b !== null);
  if (blocks.length === 0) {
    throw new Error("cbr cal_mp: 0 events parsed from guarded page — cache not overwritten");
  }
  return blocks;
}

const isRateMeeting = (title: string): boolean => title.includes("по денежно-кредитной политике");

const importanceOf = (isRate: boolean, important: boolean): CalendarImportance =>
  isRate ? (important ? "high" : "med") : "low";

/** dd.mm + год → YYYY-MM-DD. */
function fullDate(ddmm: string, year: number): string {
  const [dd, mm] = ddmm.split(".");
  return `${year}-${mm!.padStart(2, "0")}-${dd!.padStart(2, "0")}`;
}

/**
 * Резолв года: страница ЦБ показывает даты без года; берём первый год-кандидат,
 * для которого дата не в прошлом (todayMsk = null → первый кандидат, для тестов).
 */
function resolveYear(ddmm: string, years: readonly number[], todayMsk: string | null): number {
  if (todayMsk === null) return years[0]!;
  const hit = years.find((year) => fullDate(ddmm, year) >= todayMsk);
  return hit ?? years[years.length - 1]!;
}

/** Сборка CalendarEvent из блоков (чистая; кейс C1 — year без today, C2 — guard). */
export function buildCbrEvents(
  blocks: readonly CbrDayBlock[],
  years: readonly number[],
  todayMsk: string | null = null,
): CalendarEvent[] {
  return blocks.map((block) => {
    const date = fullDate(block.date, resolveYear(block.date, years, todayMsk));
    const isRate = isRateMeeting(block.title);
    const importance = importanceOf(isRate, block.important);
    return {
      id: `${isRate ? "cbr:rate" : "cbr:pub"}:${date}`,
      date,
      timeMsk: PUBLICATION_TIME_MSK,
      timezone: "Europe/Moscow" as const,
      type: isRate ? "cbr_rate" : "cbr_publication",
      category: "dkp",
      importance,
      status: "planned",
      unconfirmed: false,
      movedFromDate: null,
      title: block.title,
      details: isRate
        ? "Решение по ключевой ставке; «Резюме» — 13:30 МСК, пресс-конференция — 15:00 МСК (опорные)"
        : "Публикация Банка России (Резюме/Комментарий/Годовой отчёт)",
      tickers: [],
      sectors: [],
      impactRules: [],
      sourceKind: "cbr" as const,
      sourceName: "ЦБ РФ · cal_mp",
      sourceUrl: CBR_CAL_MP_URL,
      forecast: null,
      actual: null,
      previous: null,
      recordDate: null,
    };
  });
}

/**
 * Чистый парсер календаря ДКП: заседания КС → cbr_rate (high у опорных с
 * `icon-important`), прочие блоки → cbr_publication.
 */
export function parseCbrCalendarHtml(html: string, year: number, todayMsk: string | null = null): CalendarEvent[] {
  return buildCbrEvents(parseDayBlocks(html), [year], todayMsk);
}

/** Загрузка календаря ДКП (страница перекрывает текущий и следующий год); SWR-слой решает ошибки. */
export async function fetchCbrCalendarEvents(todayMsk: string, years: readonly number[]): Promise<CalendarEvent[]> {
  const response = await fetchWithTimeout(CBR_CAL_MP_URL, { timeoutMs: CBR_TIMEOUT_MS });
  if (!response.ok) throw new Error(`cbr cal_mp HTTP ${response.status}`);
  const html = await response.text();
  return buildCbrEvents(parseDayBlocks(html), years, todayMsk);
}
