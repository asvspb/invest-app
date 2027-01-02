/**
 * @fileoverview Источник P1 «Заседания ЦБ (КС) и публикации»: HTML `cbr.ru/dkp/cal_mp/`.
 * HTML-парсинг — shortcut: TD-79 → docs/tech-debt.md (вёрстка не API; strict guard-маркер:
 * без `calendar-main-events` или с 0 событий парсер бросает ошибку и кеш не портится).
 * Реальная разметка: `<div class="date col-md-5">12&nbsp;февраля 2027 года</div>`,
 * заголовок — `class="title"` (fallback `class="info"`), публикация — `class="info"`.
 */

import { fetchWithTimeout } from "./http";
import type { CalendarEvent, CalendarImportance } from "../src/shared/calendar-types";

export const CBR_CAL_MP_URL = "https://www.cbr.ru/dkp/cal_mp/";
const CBR_TIMEOUT_MS = 15_000;
const GUARD_MARKER = "calendar-main-events";
const BLOCK_MARKER = "main-events_day";
/** Решения по ставке и «Резюме» публикуются в 13:30 МСК (§2 P1). */
const PUBLICATION_TIME_MSK = "13:30";

const RU_MONTHS: Readonly<Record<string, number>> = {
  января: 1, февраля: 2, марта: 3, апреля: 4, мая: 5, июня: 6,
  июля: 7, августа: 8, сентября: 9, октября: 10, ноября: 11, декабря: 12,
};

interface CbrDayBlock {
  date: string; // YYYY-MM-DD (год из текста страницы)
  title: string;
  important: boolean;
}

/** &nbsp;/&amp;-сущности, теги и лишние пробелы → чистый текст. */
function cleanText(raw: string): string {
  return raw
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** «12 февраля 2027 года» → YYYY-MM-DD; null, если словесная дата не распознана. */
function parseWordDate(raw: string): string | null {
  const match = /(\d{1,2})\s+([а-яё]+)\s+(\d{4})/.exec(raw.toLowerCase());
  if (!match) return null;
  const month = RU_MONTHS[match[2]!];
  if (month === undefined) return null;
  return `${match[3]}-${String(month).padStart(2, "0")}-${match[1]!.padStart(2, "0")}`;
}

function extractDivText(block: string, className: string): string | null {
  const match = new RegExp(`class="${className}[^"]*"[^>]*>([\\s\\S]*?)<\\/div>`).exec(block);
  return match === null ? null : cleanText(match[1]!);
}

/** Разбор одного блока `main-events_day`: словесная дата, заголовок, маркер `icon-important`. */
function parseDayBlock(block: string): CbrDayBlock | null {
  const date = parseWordDate(extractDivText(block, "date") ?? "");
  if (date === null) return null;
  const title = extractDivText(block, "title") ?? extractDivText(block, "info") ?? "";
  if (title === "") return null;
  return { date, title, important: block.includes("icon-important") };
}

/** Guard-маркер + блоки дат; пустой результат = изменённая вёрстка/WAF → Error. */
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

/** Заседание КС = заголовок про ключевую ставку или денежно-кредитную политику. */
const isRateMeeting = (title: string): boolean =>
  /ключевой ставке|денежно-кредитной политике/i.test(title);

const importanceOf = (isRate: boolean, important: boolean): CalendarImportance =>
  isRate ? (important ? "high" : "med") : "low";

/** Сборка CalendarEvent из блоков; даты вне `years` отбрасываются (без угадывания года). */
export function buildCbrEvents(blocks: readonly CbrDayBlock[], years: readonly number[]): CalendarEvent[] {
  const yearSet = new Set(years);
  const out: CalendarEvent[] = [];
  for (const block of blocks) {
    if (!yearSet.has(Number(block.date.slice(0, 4)))) continue;
    const isRate = isRateMeeting(block.title);
    out.push({
      id: `${isRate ? "cbr:rate" : "cbr:pub"}:${block.date}`,
      date: block.date,
      timeMsk: PUBLICATION_TIME_MSK,
      timezone: "Europe/Moscow",
      type: isRate ? "cbr_rate" : "cbr_publication",
      category: "dkp",
      importance: importanceOf(isRate, block.important),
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
      sourceKind: "cbr",
      sourceName: "ЦБ РФ · cal_mp",
      sourceUrl: CBR_CAL_MP_URL,
      forecast: null,
      actual: null,
      previous: null,
      recordDate: null,
    });
  }
  return out;
}

/** Чистый парсер календаря ДКП за один год (кейс C1 — годовая фикстура). */
export function parseCbrCalendarHtml(html: string, year: number): CalendarEvent[] {
  return buildCbrEvents(parseDayBlocks(html), [year]);
}

/** Загрузка календаря ДКП; даты вне `years` отбрасываются (SWR-слой решает ошибки). */
export async function fetchCbrCalendarEvents(years: readonly number[]): Promise<CalendarEvent[]> {
  const response = await fetchWithTimeout(CBR_CAL_MP_URL, { timeoutMs: CBR_TIMEOUT_MS });
  if (!response.ok) throw new Error(`cbr cal_mp HTTP ${response.status}`);
  const html = await response.text();
  return buildCbrEvents(parseDayBlocks(html), years);
}
