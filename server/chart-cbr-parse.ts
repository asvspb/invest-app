/**
 * @fileoverview Разбор данных Банка России для графика: официальный курс валюты
 * (XML_dynamic.asp) и кривая бескупонной доходности ОФЗ (hd_base/zcyc_params/ — HTML).
 * Чистые функции: без сети и без БД, поэтому покрываются юнит-тестами.
 */

import type { DailyCandle } from "../src/shared/candles-aggregate";

const MS_PER_DAY = 86_400_000;

/** dd.mm.yyyy → yyyy-mm-dd; null, если формат не тот. */
export function parseCbrDate(value: string): string | null {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value.trim());
  const dd = match?.[1];
  const mm = match?.[2];
  const yyyy = match?.[3];
  if (!dd || !mm || !yyyy) return null;
  return `${yyyy}-${mm}-${dd}`;
}

/** «82,7717» → 82.7717; null, если не число. */
export function parseCbrNumber(value: string): number | null {
  const normalized = value.trim().replace(/\s| /g, "").replace(",", ".");
  if (normalized === "" || normalized === "—" || normalized === "-") return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Курс валюты из XML_dynamic.asp: `<Record Date="11.12.2026"><Nominal>1</Nominal>
 * <Value>82,7717</Value>`. В значении — рублей за Nominal единиц, поэтому курс
 * единицы = Value / Nominal.
 */
export function parseCbrDynamicXml(xml: string): DailyCandle[] {
  const byDate = new Map<string, DailyCandle>();
  const recordRe = /<Record\b([^>]*)>([\s\S]*?)<\/Record>/g;
  for (const match of xml.matchAll(recordRe)) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    const dateRaw = /Date="([^"]+)"/.exec(attrs)?.[1];
    if (!dateRaw) continue;
    const date = parseCbrDate(dateRaw);
    if (!date) continue;
    const nominal = parseCbrNumber(/<Nominal>([^<]*)<\/Nominal>/.exec(body)?.[1] ?? "") ?? 1;
    const value = parseCbrNumber(/<Value>([^<]*)<\/Value>/.exec(body)?.[1] ?? "");
    if (value === null || nominal <= 0) continue;
    const rate = value / nominal;
    if (!Number.isFinite(rate) || rate <= 0) continue;
    byDate.set(date, { date, open: rate, high: rate, low: rate, close: rate });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * История ключевой ставки из HTML-таблицы ЦБ (`/hd_base/KeyRate/`): две колонки —
 * «Дата» и «Ставка» (строки идут от новых к старым). Возвращает дневной ряд
 * (O=H=L=C=ставка, % годовых) по возрастанию даты; битые строки пропускаются.
 */
export function parseCbrKeyRateHtml(html: string): DailyCandle[] {
  const tableStart = html.search(/<table[^>]*class="[^"]*\bdata\b/i);
  if (tableStart < 0) throw new Error("cbr_keyrate: table not found");
  const tableEnd = html.indexOf("</table>", tableStart);
  if (tableEnd < 0) throw new Error("cbr_keyrate: table malformed");
  const table = html.slice(tableStart, tableEnd);
  const byDate = new Map<string, DailyCandle>();
  for (const match of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = rowCells(match[1] ?? "");
    if (cells.length < 2) continue;
    const date = parseCbrDate(cells[0] ?? "");
    if (date === null) continue;
    const rate = parseCbrNumber(cells[1] ?? "");
    if (rate === null || rate <= 0 || rate > 100) continue;
    byDate.set(date, { date, open: rate, high: rate, low: rate, close: rate });
  }
  if (byDate.size === 0) throw new Error("cbr_keyrate: no valid rows parsed");
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Текст ячейки HTML: без тегов, без &nbsp;, с обрезкой краёв. */
function cellText(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
}

/** Ячейки одной строки таблицы (th и td). */
function rowCells(rowHtml: string): string[] {
  const cells: string[] = [];
  for (const match of rowHtml.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/g)) {
    cells.push(cellText(match[1] ?? ""));
  }
  return cells;
}

/** Нормализованный срок: «0,25» → «0.25». */
function normalizeTenor(value: string): string {
  return value.trim().replace(",", ".");
}

/**
 * Кривая бескупонной доходности ОФЗ из HTML-таблицы ЦБ.
 *
 * Шапка двухуровневая: «Дата» (rowspan=2) + «Срок до погашения, лет», ниже отдельной
 * строкой — сроки (0,25 … 30). В строке данных первая ячейка — дата, дальше значения
 * по срокам в том же порядке, поэтому колонка срока в строке данных = колонка срока
 * в шапке + 1.
 *
 * Возвращает ряд для каждого найденного срока (ключ — срок нормализованной строкой).
 */
export function parseCbrZcycHtml(html: string): Record<string, DailyCandle[]> {
  const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => rowCells(m[1] ?? ""));
  // Строка шапки со сроками: все её ячейки — числа (в строках данных первая ячейка — дата).
  const headerIndex = rows.findIndex((cells) => cells.length >= 5
    && cells.every((cell) => /^\d+(,\d+)?$/.test(cell)));
  const header = headerIndex >= 0 ? rows[headerIndex] : undefined;
  if (!header) throw new Error("cbr_zcyc: unexpected table header");
  const tenors = header.map(normalizeTenor);
  const series = new Map<string, Map<string, DailyCandle>>();
  for (const cells of rows.slice(headerIndex + 1)) {
    if (cells.length !== tenors.length + 1) continue;
    const date = parseCbrDate(cells[0] ?? "");
    if (!date) continue;
    for (let i = 0; i < tenors.length; i += 1) {
      const value = parseCbrNumber(cells[i + 1] ?? "");
      if (value === null || value <= 0) continue;
      const tenor = tenors[i];
      if (!tenor) continue;
      const bucket = series.get(tenor) ?? new Map<string, DailyCandle>();
      bucket.set(date, { date, open: value, high: value, low: value, close: value });
      series.set(tenor, bucket);
    }
  }
  const result: Record<string, DailyCandle[]> = {};
  for (const [tenor, bucket] of series) {
    result[tenor] = [...bucket.values()].sort((a, b) => a.date.localeCompare(b.date));
  }
  return result;
}

/**
 * Неперекрывающиеся чанки [from, till] длиной не более chunkDays — ЦБ отдаёт
 * длинные диапазоны очень медленно (5+ лет — таймаут).
 */
export function buildDateChunks(
  fromIso: string,
  tillIso: string,
  chunkDays: number,
): Array<{ from: string; till: string }> {
  const start = Date.parse(`${fromIso}T00:00:00Z`);
  const end = Date.parse(`${tillIso}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return [];
  const chunks: Array<{ from: string; till: string }> = [];
  const step = Math.max(1, Math.round(chunkDays)) * MS_PER_DAY;
  for (let cursor = start; cursor <= end; cursor += step) {
    const chunkEnd = Math.min(cursor + step - MS_PER_DAY, end);
    chunks.push({
      from: new Date(cursor).toISOString().slice(0, 10),
      till: new Date(chunkEnd).toISOString().slice(0, 10),
    });
  }
  return chunks;
}
