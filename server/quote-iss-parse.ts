/**
 * @fileoverview Разбор marketdata MOEX ISS: строки → SECID, котировки и
 * дата торгового дня. Вынесено из quote-providers, чтобы тот не превышал
 * лимит в 300 строк.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface IssRow {
  secid: string;
  last: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  /** Дата торгового дня (пусто — провайдер не отдал). */
  date: string;
  volume?: number;
}

function numRow(row: unknown[] | undefined, index: number): number | null {
  const value = row?.[index];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Торговая дата снимка ISS.
 *
 * MOEX не торгует по субботам и воскресеньям (проверено по истории
 * SNDX/CETS/TQBR/RFUD), но в выходные ISS публикует снимок с датой выходного
 * дня — и значения в нём **не** равны пятничному закрытию (TQBR: LAST 276,97
 * против 277,99 в истории; IMOEX: 2212,07 против 2219,72). Поэтому такой
 * снимок не принимаем: иначе в графике появится несуществующая свеча
 * выходного дня, а пятничный бар будет искажён.
 */
export function toTradingDay(date: string): string {
  if (!ISO_DATE.test(date)) return "";
  const day = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return "";
  const weekday = day.getUTCDay();
  // 0 — воскресенье, 6 — суббота.
  return weekday === 0 || weekday === 6 ? "" : date;
}

/**
 * Дата торгового дня из marketdata ISS.
 * Индексы (SNDX/RTSI) и фортсы отдают TRADEDATE; акции TQBR и валюты CETS —
 * только SYSTIME (это время последнего обновления, не всегда дата торгов).
 */
function readIssDate(row: unknown[], idx: (name: string) => number): string {
  const traded = String(row[idx("TRADEDATE")] ?? "").slice(0, 10);
  if (ISO_DATE.test(traded)) return toTradingDay(traded);
  const systime = String(row[idx("SYSTIME")] ?? "").slice(0, 10);
  return ISO_DATE.test(systime) ? toTradingDay(systime) : "";
}

/** Разбор marketdata ISS: строки → SECID + котировки. */
export function parseIssMarketData(raw: unknown): IssRow[] {
  if (!isRecord(raw) || !isRecord(raw.marketdata)) return [];
  const columns = raw.marketdata.columns;
  if (!Array.isArray(columns)) return [];
  const idx = (name: string): number => columns.indexOf(name);
  const rows = raw.marketdata.data;
  if (!Array.isArray(rows)) return [];
  const out: IssRow[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const secid = String(row[idx("SECID")] ?? "");
    if (!secid) continue;
    const date = readIssDate(row, idx);
    // Индексы отдают текущую цену в CURRENTVALUE, акции — в LAST.
    const last = numRow(row, idx("LAST")) ?? numRow(row, idx("CURRENTVALUE"));
    // OPENVALUE есть только у индексов, OPEN — у акций, валют и фортсов.
    const open = numRow(row, idx("OPEN")) ?? numRow(row, idx("OPENVALUE"));
    const high = numRow(row, idx("HIGH"));
    const low = numRow(row, idx("LOW"));
    // Объём в live-баре не ставим: в marketdata его нет, а VOLTODAY измеряется
    // в лотах, тогда как VOLUME в истории — в штуках. Смешивать шкалы нельзя.
    out.push({ secid, last, open, high, low, date });
  }
  return out;
}
