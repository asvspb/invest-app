/**
 * @fileoverview Премия за риск акций РФ (ERP) — чистое ядро (Этап M3).
 * Дивидендная доходность IMOEX 12M — из разрыва MCFTR/IMOEX; ERP — спреды к
 * RU05Y (as-of ≤ 14 кал. дней) и RUSFAR (exact join). Чистые функции: no DOM/SQLite/fetch.
 */

import { percentileMidRank } from "./indicators";
import { computeSampleZScore } from "./synthetic-series";
import { computeSyntheticQuantiles } from "./synthetic-quantiles";
import type { DailyCandle } from "./candles-aggregate";
import type { RealYieldSnapshot } from "./real-yield-breakeven";

export const TRADING_DAYS_12M = 252;
/** Окно 5-летней статистики (календарных дней) и пороги полноты; лаг RU05Y ≤ 14 кал. дней. */
export const ERP_STATS_WINDOW_DAYS = 1826;
export const ERP_MIN_STATS_POINTS = 60;
export const ERP_FULL_WINDOW_POINTS = 504;
export const RU05Y_MAX_LAG_DAYS = 14;
/** Хвост истории в ответе; выбросы див. доходности, %. */
export const ERP_HISTORY_CAP = 252;
export const DIV_YIELD_MIN_PCT = -1;
export const DIV_YIELD_MAX_PCT = 40;
const MS_PER_DAY = 86_400_000;

export type ErpRegime = "insufficient" | "extreme_low" | "low" | "normal" | "high" | "extreme_high";

export const ERP_REGIME_LABELS: Readonly<Record<ErpRegime, string>> = {
  insufficient: "Недостаточно данных",
  extreme_low: "Экстремально низко",
  low: "Низко",
  normal: "Средне",
  high: "Высоко",
  extreme_high: "Экстремально высоко",
};

export const VALUATION_GUIDE_TEXT =
  "Как читать: «Див. доходность IMOEX 12M» — валовая доходность из разрыва MCFTR/IMOEX за 252 торговых дня (до НДФЛ, оценка по индексам). " +
  "«ERP к ОФЗ 5Y» — див. доходность минус RU05Y (КБД ЦБ, лаг до 14 кал. дней); «ERP к RUSFAR» — к ставке о/н. " +
  "P10/P50/P90 и процентиль — 5-летнее распределение ERP; zScore — линейный, без логарифма (ERP бывает отрицательным). " +
  "«Breakeven Фишера» — вменённая инфляция из пары «ОФЗ номинал − ОФЗ-ИН реальная»: (1+номинал)/(1+реальная) − 1; это сравнение доходностей, не прогноз инфляции. " +
  "Всё — справочные расчёты, не торговые рекомендации.";

/** Точка ERP-ряда по оси IMOEX. */
export interface ErpPoint {
  date: string;
  divYield12mPct: number;
  ru05yPct: number | null; erpOfz5yPct: number | null;
  rusfarPct: number | null; erpRusfarPct: number | null;
}

export interface ErpSnapshot {
  asOf: string | null;
  divYield12mPct: number | null;
  ru05yPct: number | null; erpOfz5yPct: number | null;
  rusfarPct: number | null; erpRusfarPct: number | null;
  percentile: number | null; zScore: number | null;
  p10: number | null; p50: number | null; p90: number | null;
  regime: ErpRegime; regimeLabel: string;
  shortWindow: boolean; sampleCount: number;
  history: ErpPoint[];
}

/** Полный снимок /api/market/valuation: один контур может отсутствовать. */
export interface MarketValuationSnapshot {
  asOf: string;
  erp: ErpSnapshot | null;
  realYield: RealYieldSnapshot | null;
  errors: string[];
}

/** Компактный контекст для /api/screener?group=indices и карточки радара. */
export interface ValuationCompactSummary {
  asOf: string | null;
  erpOfz5yPct: number | null; erpPercentile: number | null; erpRegimeLabel: string;
  divYield12mPct: number | null; ru05yPct: number | null;
  realYieldMedianPct: number | null; breakevenMedianPct: number | null;
  linkerCount: number;
}

function closeByDate(points: DailyCandle[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const p of points) if (Number.isFinite(p.close)) map.set(p.date, p.close);
  return map;
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / MS_PER_DAY);
}

function round2(v: number | null): number | null { return v === null ? null : Number(v.toFixed(2)); }

/** As-of lookup (дата → значение при лаге ≤ max): бинарный поиск, O(log n). */
type AsOfLookup = (date: string, maxLagDays: number) => number | null;

function asOfLookup(series: Map<string, number>): AsOfLookup {
  const dates = [...series.keys()].sort();
  return (date: string, maxLagDays: number): number | null => {
    let lo = 0;
    let hi = dates.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (dates[mid]! <= date) { found = mid; lo = mid + 1; } else { hi = mid - 1; }
    }
    if (found < 0) return null;
    const d = dates[found]!;
    return daysBetween(d, date) > maxLagDays ? null : series.get(d)!;
  };
}

/** ERP к RU05Y (as-of ≤ 14 кал. дней) и к RUSFAR (exact join) для одной точки. */
function attachSpreads(date: string, divYield: number, ru05y: AsOfLookup, rusfar: Map<string, number>): ErpPoint {
  const ru05yPct = ru05y(date, RU05Y_MAX_LAG_DAYS);
  const rusfarPct = rusfar.get(date) ?? null;
  return {
    date,
    divYield12mPct: divYield,
    ru05yPct,
    erpOfz5yPct: ru05yPct === null ? null : round2(divYield - ru05yPct),
    rusfarPct,
    erpRusfarPct: rusfarPct === null ? null : round2(divYield - rusfarPct),
  };
}

/**
 * Ряд валовой 12M див. доходности IMOEX из разрыва MCFTR/IMOEX:
 * ((MCFTR[i]/MCFTR[i−252]) / (IMOEX[i]/IMOEX[i−252]) − 1) × 100; выбросы (−1..40) отброшены.
 */
export function computeImpliedDivYieldSeries(mcftr: DailyCandle[], imoex: DailyCandle[]): ErpPoint[] {
  const mcftrCloses = closeByDate(mcftr);
  // Чистая функция не должна зависеть от ORDER BY источника: сортируем по дате сами.
  const imoexPoints = imoex
    .filter((p) => Number.isFinite(p.close))
    .sort((a, b) => a.date.localeCompare(b.date));
  const out: ErpPoint[] = [];
  for (let i = TRADING_DAYS_12M; i < imoexPoints.length; i += 1) {
    const curr = imoexPoints[i]!;
    const past = imoexPoints[i - TRADING_DAYS_12M]!;
    const mcftrNow = mcftrCloses.get(curr.date);
    const mcftrPast = mcftrCloses.get(past.date);
    if (mcftrNow === undefined || mcftrPast === undefined || mcftrPast === 0) continue;
    const divYield = (mcftrNow / mcftrPast / (curr.close / past.close) - 1) * 100;
    if (!Number.isFinite(divYield) || divYield < DIV_YIELD_MIN_PCT || divYield > DIV_YIELD_MAX_PCT) continue;
    out.push({ date: curr.date, divYield12mPct: divYield, ru05yPct: null, erpOfz5yPct: null, rusfarPct: null, erpRusfarPct: null });
  }
  return out;
}

function classifyErpRegime(percentile: number | null, sampleCount: number): ErpRegime {
  if (percentile === null || sampleCount < ERP_MIN_STATS_POINTS) return "insufficient";
  if (percentile < 10) return "extreme_low";
  if (percentile < 40) return "low";
  if (percentile <= 60) return "normal";
  if (percentile <= 90) return "high";
  return "extreme_high";
}

/**
 * 5Y-статистика по ПОЛНОЙ истории (окно 1826 кал. дней от последней даты).
 * Текущее значение ERP обязательно: без него (лаг RU05Y > 14 дн.) — null/insufficient.
 */
function computeErpStats(history: ErpPoint[]): Pick<ErpSnapshot,
  "percentile" | "zScore" | "p10" | "p50" | "p90" | "regime" | "regimeLabel" | "shortWindow" | "sampleCount"> {
  const last = history.at(-1) ?? null;
  const lastErp = last?.erpOfz5yPct ?? null;
  const cutoff = last === null ? "" : new Date(Date.parse(`${last.date}T00:00:00Z`) - ERP_STATS_WINDOW_DAYS * MS_PER_DAY)
    .toISOString().slice(0, 10);
  const windowValues = history.filter((p) => p.erpOfz5yPct !== null && p.date >= cutoff).map((p) => p.erpOfz5yPct!);
  const sampleCount = windowValues.length;
  const enough = sampleCount >= ERP_MIN_STATS_POINTS && lastErp !== null;
  const percentile = enough ? percentileMidRank(windowValues, lastErp) : null;
  const quantiles = enough ? computeSyntheticQuantiles(windowValues, ERP_MIN_STATS_POINTS) : { p10: null, p50: null, p90: null };
  const regime = classifyErpRegime(percentile, sampleCount);
  return {
    percentile: percentile === null ? null : Number(percentile.toFixed(1)),
    zScore: enough ? computeSampleZScore(windowValues, lastErp, false) : null,
    p10: round2(quantiles.p10), p50: round2(quantiles.p50), p90: round2(quantiles.p90),
    regime,
    regimeLabel: ERP_REGIME_LABELS[regime],
    shortWindow: sampleCount < ERP_FULL_WINDOW_POINTS,
    sampleCount,
  };
}

/**
 * Снимок ERP: последний валидный ERP к ОФЗ 5Y + 5Y-статистика по полной истории;
 * поле `history` — хвост ERP_HISTORY_CAP. Нет точек с обеими ногами → null.
 */
export function computeErpSnapshot(mcftr: DailyCandle[], imoex: DailyCandle[], ru05y: DailyCandle[], rusfar: DailyCandle[]): ErpSnapshot {
  const raw = computeImpliedDivYieldSeries(mcftr, imoex);
  const ru05yLookup = asOfLookup(closeByDate(ru05y));
  const rusfarCloses = closeByDate(rusfar);
  const mappedHistory = raw.map((p) => attachSpreads(p.date, p.divYield12mPct, ru05yLookup, rusfarCloses));
  const last = mappedHistory.at(-1) ?? null;
  return {
    asOf: last?.date ?? null,
    divYield12mPct: last?.divYield12mPct ?? null,
    ru05yPct: last?.ru05yPct ?? null,
    erpOfz5yPct: last?.erpOfz5yPct ?? null,
    rusfarPct: last?.rusfarPct ?? null,
    erpRusfarPct: last?.erpRusfarPct ?? null,
    ...computeErpStats(mappedHistory),
    history: mappedHistory.slice(-ERP_HISTORY_CAP),
  };
}

/** Компактная сводка для «Рейтинга» и радара перекладки (справочный слой). */
export function toValuationSummary(snapshot: MarketValuationSnapshot | null): ValuationCompactSummary {
  const erp = snapshot?.erp ?? null;
  const realYield = snapshot?.realYield ?? null;
  return {
    asOf: erp?.asOf ?? realYield?.asOf ?? null,
    erpOfz5yPct: erp?.erpOfz5yPct ?? null,
    erpPercentile: erp?.percentile ?? null,
    erpRegimeLabel: erp?.regimeLabel ?? ERP_REGIME_LABELS.insufficient,
    divYield12mPct: erp?.divYield12mPct ?? null,
    ru05yPct: erp?.ru05yPct ?? null,
    realYieldMedianPct: realYield?.medianRealYieldPct ?? null,
    breakevenMedianPct: realYield?.medianBreakevenPct ?? null,
    linkerCount: realYield?.sampleCount ?? 0,
  };
}
