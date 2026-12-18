/**
 * @fileoverview Низкоуровневые хелперы MOEX ISS-таблиц (вынесено из bond-moex.ts
 * ради бюджета строк): чтение таблиц, ячейки, числа, даты, склейка страниц.
 * Pure functions, no fetch, no DOM.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface IssTable {
  columns: string[];
  rows: unknown[][];
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function readTable(raw: unknown, section: string): IssTable | null {
  if (!isRecord(raw) || !isRecord(raw[section])) return null;
  const table = raw[section];
  if (!Array.isArray(table.columns) || !Array.isArray(table.data)) return null;
  const columns = table.columns.filter((c): c is string => typeof c === "string");
  const rows = table.data.filter((row): row is unknown[] => Array.isArray(row));
  return { columns, rows };
}

export function cell(row: unknown[], columns: string[], name: string): unknown {
  const index = columns.indexOf(name);
  return index >= 0 && index < row.length ? row[index] : null;
}

export function toNumber(value: unknown): number | null {
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(num) ? num : null;
}

export function toText(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

export function toIsoDate(value: unknown): string | null {
  const text = toText(value);
  return text !== null && ISO_DATE.test(text) && !text.startsWith("0000") ? text : null;
}

/** Нормализация валюты номинала: "SUR" | "RUB" | пусто → "RUB", иначе верхний регистр. */
export function normalizeFaceUnit(raw: unknown): string {
  if (typeof raw !== "string" || raw.trim() === "") return "RUB";
  const unit = raw.trim().toUpperCase();
  return unit === "SUR" ? "RUB" : unit;
}

/**
 * ISS bondization is paginated (default limit=20). Merge pages into one
 * `{ coupons, amortizations }` object so later coupons are not lost.
 */
export function mergeBondizationPages(pages: unknown[]): unknown {
  const merged: Record<string, { columns: unknown[]; data: unknown[] }> = {};

  for (const page of pages) {
    if (!isRecord(page)) continue;
    for (const section of ["coupons", "amortizations"]) {
      const table = page[section];
      if (!isRecord(table)) continue;
      const columns = Array.isArray(table.columns) ? table.columns : [];
      const data = Array.isArray(table.data) ? table.data : [];
      const target: { columns: unknown[]; data: unknown[] } = merged[section] ?? { columns, data: [] };
      if (columns.length > 0) target.columns = columns;
      target.data.push(...data);
      merged[section] = target;
    }
  }
  return merged;
}
