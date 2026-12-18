/**
 * @fileoverview Pure BPIF history core: series alignment, FX conversion of iNAV,
 * premium/discount stats, cumulative-return transforms and range filtering
 * (карточка «История цены и iNAV + бенчмарк»).
 */

import { DAYS_1M, DAYS_3M, DAYS_1Y, computeBpifReturn, type BpifBenchmarkId } from "./screener-bpif";

export const DAYS_6M = 182;
export const HISTORY_FX_MAX_LAG_DAYS = 14;
const ALIGN_MAX_LAG_DAYS = 7;
const MS_PER_DAY = 86_400_000;

export type BpifHistoryRange = "1m" | "3m" | "6m" | "1y";
export type BpifHistoryMode = "price" | "return";

export interface BpifHistoryPoint {
  date: string;
  close: number;
}

export interface BpifHistoryResponse {
  secid: string;
  inavId: string | null;
  inavCurrency: string | null;
  inavFxConverted: boolean;
  benchmarkId: BpifBenchmarkId | null;
  benchmarkLabel: string | null;
  price: BpifHistoryPoint[];
  inav: BpifHistoryPoint[];
  benchmark: BpifHistoryPoint[];
  stale?: boolean;
}

export interface BpifHistoryFxRate {
  rateDate: string;
  rate: number;
}

export interface AlignedBpifHistoryRow {
  date: string;
  price: number | null;
  inav: number | null;
  premiumPct: number | null;
  benchmark: number | null;
}

export interface BpifHistorySummary {
  firstDate: string;
  lastDate: string;
  days: number;
  priceReturnPct: number | null;
  inavReturnPct: number | null;
  benchmarkReturnPct: number | null;
  trackingDiffPp: number | null;
  latestPremiumPct: number | null;
  minPremiumPct: number | null;
  maxPremiumPct: number | null;
  avgPremiumPct: number | null;
  firstPrice: number | null;
  lastPrice: number | null;
}

export interface BpifHistoryLinePoint {
  time: string;
  value: number | null;
}

export interface BpifHistoryChartData {
  price: BpifHistoryLinePoint[];
  inav: BpifHistoryLinePoint[];
  benchmark: BpifHistoryLinePoint[];
}

export const BPIF_HISTORY_UI_TEXT = {
  TITLE: "История цены и iNAV",
  MODE_LABEL: "Режим",
  MODE_PRICE: "Цена, ₽",
  MODE_RETURN: "Доходность, %",
  RANGE_LABEL: "Окно",
  RANGE: { "1m": "1М", "3m": "3М", "6m": "6М", "1y": "1Г" } as Record<BpifHistoryRange, string>,
  RANGE_ORDER: ["1m", "3m", "6m", "1y"] as BpifHistoryRange[],
  BENCHMARK_TOGGLE: "Бенчмарк",
  SERIES: { PRICE: "Цена фонда", INAV: "iNAV", BENCHMARK: "Бенчмарк" },
  PREMIUM: "Премия",
  KPI: {
    PRICE: "Цена фонда",
    FUND_RETURN: "Доходность фонда за окно",
    INAV: "iNAV",
    BENCHMARK: "Бенчмарк за окно",
    TD: "vs бенчмарк (TD)",
    PREMIUM: "Премия/дисконт",
    PREMIUM_RANGE: "мин / макс",
    PERIOD: "Период",
    DAYS_SHORT: "торг. дней",
  },
  HINT: {
    FOOTNOTE:
      "EOD-закрытия MOEX ISS: цена — TQBR (до 22.06.2026 — TQTF), iNAV — доска INAV; "
      + "бенчмарк — тот же ряд, что в мониторинге. В «Цена, ₽» бенчмарк приведён к стартовой "
      + "цене фонда; в «Доходность, %» все ряды нормированы от начала окна.",
    FX: "iNAV пересчитан в ₽ по курсу ЦБ",
    NO_INAV: "iNAV по фонду недоступен — показана только цена",
    STALE: "устаревшие данные (кеш)",
  },
  CLOSE: "Закрыть",
  REFRESH: "Обновить",
  COLLAPSE: "Свернуть",
  EXPAND: "Развернуть",
  LOADING: "Загрузка истории…",
  EMPTY: "История недоступна",
  NO_DATA: "—",
  PP: "п.п.",
} as const;

const round2 = (v: number): number => Number(v.toFixed(2));
const daysBetween = (laterIso: string, earlierIso: string): number =>
  Math.round((Date.parse(`${laterIso}T00:00:00Z`) - Date.parse(`${earlierIso}T00:00:00Z`)) / MS_PER_DAY);

export function rangeToDays(range: BpifHistoryRange): number {
  switch (range) {
    case "1m": return DAYS_1M;
    case "3m": return DAYS_3M;
    case "6m": return DAYS_6M;
    case "1y": return DAYS_1Y;
  }
}

export function rangeFromDate(lastDate: string, range: BpifHistoryRange): string {
  const ms = Date.parse(`${lastDate}T00:00:00Z`) - rangeToDays(range) * MS_PER_DAY;
  return new Date(ms).toISOString().slice(0, 10);
}

/** iNAV в валюте → ₽ по курсу ЦБ (последний курс ≤ даты, лаг ≤ 14 дн.). */
export function convertInavToRub(
  points: BpifHistoryPoint[],
  fxRows: ReadonlyArray<BpifHistoryFxRate>,
): BpifHistoryPoint[] {
  if (fxRows.length === 0) return [];
  const sorted = [...fxRows].sort((a, b) => a.rateDate.localeCompare(b.rateDate));
  const out: BpifHistoryPoint[] = [];
  let index = -1;
  for (const point of points) {
    while (index + 1 < sorted.length && (sorted[index + 1]?.rateDate ?? "") <= point.date) index += 1;
    const row = index >= 0 ? sorted[index] : undefined;
    if (!row || row.rate <= 0 || !(point.close > 0)) continue;
    if (daysBetween(point.date, row.rateDate) > HISTORY_FX_MAX_LAG_DAYS) continue;
    out.push({ date: point.date, close: Number((point.close * row.rate).toFixed(4)) });
  }
  return out;
}

function valueAsOf(
  points: BpifHistoryPoint[],
  index: { value: number },
  date: string,
): number | null {
  let i = index.value;
  while (i + 1 < points.length && (points[i + 1]?.date ?? "") <= date) i += 1;
  index.value = i;
  const point = points[i];
  if (!point || point.date > date) return null;
  if (daysBetween(date, point.date) > ALIGN_MAX_LAG_DAYS) return null;
  return point.close > 0 ? point.close : null;
}

/**
 * Выравнивание рядов по датам цены: iNAV и бенчмарк берутся as-of
 * (последняя точка ≤ даты, лаг ≤ 7 дн.); премия считается по цене и iNAV.
 */
export function alignBpifHistory(response: BpifHistoryResponse, range: BpifHistoryRange): AlignedBpifHistoryRow[] {
  const price = [...response.price].filter((p) => p.close > 0).sort((a, b) => a.date.localeCompare(b.date));
  if (price.length === 0) return [];
  const lastDate = price[price.length - 1]?.date ?? "";
  const from = rangeFromDate(lastDate, range);
  const inav = [...response.inav].filter((p) => p.close > 0).sort((a, b) => a.date.localeCompare(b.date));
  const bench = [...response.benchmark].filter((p) => p.close > 0).sort((a, b) => a.date.localeCompare(b.date));
  const inavIdx = { value: 0 };
  const benchIdx = { value: 0 };
  const rows: AlignedBpifHistoryRow[] = [];
  for (const point of price) {
    if (point.date < from) continue;
    const inavValue = valueAsOf(inav, inavIdx, point.date);
    const benchValue = valueAsOf(bench, benchIdx, point.date);
    const premiumPct = inavValue !== null ? round2((point.close / inavValue - 1) * 100) : null;
    rows.push({
      date: point.date,
      price: point.close,
      inav: inavValue,
      premiumPct,
      benchmark: benchValue,
    });
  }
  return rows;
}

export function computeBpifHistorySummary(rows: AlignedBpifHistoryRow[]): BpifHistorySummary | null {
  if (rows.length === 0) return null;
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (!first || !last) return null;
  const firstInav = rows.find((r) => r.inav !== null)?.inav ?? null;
  const lastInav = [...rows].reverse().find((r) => r.inav !== null)?.inav ?? null;
  const firstBench = rows.find((r) => r.benchmark !== null)?.benchmark ?? null;
  const lastBench = [...rows].reverse().find((r) => r.benchmark !== null)?.benchmark ?? null;
  const priceReturnPct = computeBpifReturn(last.price, first.price);
  const inavReturnPct = computeBpifReturn(lastInav, firstInav);
  const benchmarkReturnPct = computeBpifReturn(lastBench, firstBench);
  // TD честен только когда бенчмарк покрывает ровно то же окно, что и цена.
  const trackingDiffPp = first.benchmark !== null && benchmarkReturnPct !== null && priceReturnPct !== null
    ? round2(priceReturnPct - benchmarkReturnPct)
    : null;
  const premiums = rows
    .map((r) => r.premiumPct)
    .filter((v): v is number => v !== null);
  const latestPremiumPct = premiums.length > 0 ? premiums[premiums.length - 1] ?? null : null;
  const minPremiumPct = premiums.length > 0 ? Math.min(...premiums) : null;
  const maxPremiumPct = premiums.length > 0 ? Math.max(...premiums) : null;
  const avgPremiumPct = premiums.length > 0
    ? round2(premiums.reduce((sum, v) => sum + v, 0) / premiums.length)
    : null;
  return {
    firstDate: first.date,
    lastDate: last.date,
    days: rows.length,
    priceReturnPct,
    inavReturnPct,
    benchmarkReturnPct,
    trackingDiffPp,
    latestPremiumPct,
    minPremiumPct,
    maxPremiumPct,
    avgPremiumPct,
    firstPrice: first.price,
    lastPrice: last.price,
  };
}

/** Точки для графика: абсолютные (₽; бенчмарк приведён к старту фонда) или % от начала. */
export function toBpifHistoryChart(rows: AlignedBpifHistoryRow[], mode: BpifHistoryMode): BpifHistoryChartData {
  if (mode === "price") {
    const baseRow = rows.find((r) => r.price !== null && r.benchmark !== null);
    const scale = baseRow && baseRow.price !== null && baseRow.benchmark !== null && baseRow.benchmark > 0
      ? baseRow.price / baseRow.benchmark
      : null;
    return {
      price: rows.map((r) => ({ time: r.date, value: r.price })),
      inav: rows.map((r) => ({ time: r.date, value: r.inav })),
      benchmark: rows.map((r) => ({
        time: r.date,
        value: r.benchmark !== null && scale !== null ? Number((r.benchmark * scale).toFixed(4)) : null,
      })),
    };
  }
  const basePrice = rows.find((r) => r.price !== null)?.price ?? null;
  const baseInav = rows.find((r) => r.inav !== null)?.inav ?? null;
  const baseBench = rows.find((r) => r.benchmark !== null)?.benchmark ?? null;
  const rel = (value: number | null, base: number | null): number | null => {
    if (value === null || base === null || base <= 0) return null;
    return round2((value / base - 1) * 100);
  };
  return {
    price: rows.map((r) => ({ time: r.date, value: rel(r.price, basePrice) })),
    inav: rows.map((r) => ({ time: r.date, value: rel(r.inav, baseInav) })),
    benchmark: rows.map((r) => ({ time: r.date, value: rel(r.benchmark, baseBench) })),
  };
}

export function pointByDateMap(rows: AlignedBpifHistoryRow[]): Map<string, AlignedBpifHistoryRow> {
  return new Map(rows.map((row) => [row.date, row]));
}
