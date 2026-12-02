/**
 * @fileoverview Date and number-input helpers shared by bond v2 modules.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string): boolean {
  return ISO_DATE.test(value);
}

/** UTC midnight for a valid YYYY-MM-DD, null otherwise. */
export function parseIsoDate(value: string): number | null {
  if (!isIsoDate(value)) return null;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7)) - 1;
  const day = Number(value.slice(8, 10));
  const ms = Date.UTC(year, month, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year
    || check.getUTCMonth() !== month
    || check.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

export function toIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Same calendar day N years later; Feb 29 clamps to Feb 28 in non-leap years. */
export function addYearsIso(iso: string, years: number): string {
  const year = Number(iso.slice(0, 4)) + years;
  const month = iso.slice(5, 7);
  const day = Number(iso.slice(8, 10));
  const lastDay = new Date(Date.UTC(year, Number(month), 0)).getUTCDate();
  return `${year}-${month}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
}

/** Add whole months, clamping the day to the last day of the target month. */
export function addMonthsIso(iso: string, months: number): string {
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7)) - 1;
  const day = Number(iso.slice(8, 10));
  const total = year * 12 + month + months;
  const nextYear = Math.floor(total / 12);
  const nextMonth = total % 12;
  const lastDay = new Date(Date.UTC(nextYear, nextMonth + 1, 0)).getUTCDate();
  return `${nextYear}-${String(nextMonth + 1).padStart(2, "0")}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
}

/** Decimal input string ("98,5") → number; NaN when invalid. */
export function parseDecimalInput(raw: string): number {
  return parseFloat(raw.replace(",", ".").replace(/\s/g, ""));
}
