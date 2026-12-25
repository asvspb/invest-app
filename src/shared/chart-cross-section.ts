/**
 * @fileoverview Кросс-секционная валидация «Тестера стратегий» Pro 5-Axis (C3): корзина
 * 25 TQBR-бумаг MOEX (срез 2026-12-14), 2 режима, агрегаты (медиана/IQR, hit-rates, вердикт).
 * Чистый модуль: без сети, SQLite и DOM — данные передаются картами тикеров.
 */

import { runProBacktest } from "./chart-backtest";
import { DEFAULT_BACKTEST_CONFIG, type ChartTf } from "./chart-backtest-types";
import type { MacroRegimePoint } from "./macro-regime-series";
import type { DividendRecord } from "./chart-total-return";
import type { RuoniaPoint } from "./ruonia-curve";
import type { Candle } from "./indicators";
import {
  MOEX_CROSS_SECTION_UNIVERSE, CROSS_SECTION_MODES, MIN_CROSS_SECTION_BARS, MIN_OOS_TRADES,
  type CrossSectionSector, type CrossSectionOptions, type UniverseEntry,
} from "./chart-cross-section-universe";

export {
  MOEX_CROSS_SECTION_UNIVERSE, CROSS_SECTION_MODES, MIN_CROSS_SECTION_BARS, MIN_OOS_TRADES,
} from "./chart-cross-section-universe";
export type {
  CrossSectionSector, UniverseEntry, CrossSectionMode, CrossSectionOptions,
} from "./chart-cross-section-universe";

const TF: ChartTf = "D";
const ALPHA_SHARPE_MIN = 0.3;
const ALPHA_EXPOSURE_HIT_MIN = 60;
const DD_REDUCER_FRACTION = 0.6;
const DD_TYPICAL_RATIO = 0.5;

export interface CrossSectionRow {
  secid: string;
  ticker: string;
  sector: CrossSectionSector;
  bars: number;
  firstDate: string;
  lastDate: string;
  trades: number;
  netPct: number | null;
  cagrPct: number | null;
  buyHoldPct: number | null;
  exposureMatchedPct: number | null;
  sharpe: number | null;
  sortino: number | null;
  maxDrawdownPct: number | null;
  buyHoldMaxDrawdownPct: number | null;
  calmarRatio: number | null;
  exposurePct: number | null;
  oosNetPct: number | null;
  oosTrades: number;
  ruoniaCoveragePct: number | null;
  /** Лонг-входов отменено Macro Regime Filter (acute_stress); 0 — фильтр выключен. */
  skippedByMacroCount: number;
  totalReturnApplied: number;
  splitAdjustCount: number;
}

export interface CrossSectionExcluded {
  ticker: string;
  sector: CrossSectionSector;
  reason: string;
}

export interface CrossSectionResult {
  included: CrossSectionRow[];
  excluded: CrossSectionExcluded[];
}

function rowFromResult(entry: UniverseEntry, ticker: string, candles: readonly Candle[], res: ReturnType<typeof runProBacktest>): CrossSectionRow {
  const m = res.metrics;
  return {
    secid: entry.secid,
    ticker,
    sector: entry.sector,
    bars: candles.length,
    firstDate: candles[0]?.date ?? "",
    lastDate: candles[candles.length - 1]?.date ?? "",
    trades: m.totalTrades,
    netPct: m.netProfitPct,
    cagrPct: m.cagrPct,
    buyHoldPct: m.buyHoldPct,
    exposureMatchedPct: m.exposureMatchedPct,
    sharpe: m.sharpe,
    sortino: m.sortino,
    maxDrawdownPct: m.maxDrawdownPct,
    buyHoldMaxDrawdownPct: m.buyHoldMaxDrawdownPct,
    calmarRatio: m.calmarRatio,
    exposurePct: m.exposurePct,
    oosNetPct: res.outOfSample.netProfitPct,
    oosTrades: res.outOfSample.tradesCount,
    ruoniaCoveragePct: m.ruoniaCoveragePct,
    skippedByMacroCount: m.skippedByMacroCount,
    totalReturnApplied: res.totalReturnMeta?.appliedCount ?? 0,
    splitAdjustCount: res.totalReturnMeta?.splitAdjustCount ?? 0,
  };
}

/** Прогон корзины: `SECID.TQBR` с >= 1000 баров и без split-флага → `included`, иначе `excluded`. */
export function runCrossSection(
  candles: ReadonlyMap<string, Candle[]>,
  dividends: ReadonlyMap<string, DividendRecord[]>,
  ruonia: readonly RuoniaPoint[],
  options: CrossSectionOptions = {},
  macroRegime?: readonly MacroRegimePoint[],
): CrossSectionResult {
  const opts = { ...CROSS_SECTION_MODES[0]!.options, ...options };
  const included: CrossSectionRow[] = [];
  const excluded: CrossSectionExcluded[] = [];
  for (const entry of MOEX_CROSS_SECTION_UNIVERSE) {
    const ticker = `${entry.secid}.TQBR`;
    const raw = candles.get(ticker) ?? [];
    if (raw.length < MIN_CROSS_SECTION_BARS) {
      const reason = raw.length === 0 ? "нет данных (0 баров)" : `< ${MIN_CROSS_SECTION_BARS} баров (${raw.length})`;
      excluded.push({ ticker, sector: entry.sector, reason });
      continue;
    }
    const sorted = [...raw].sort((a, b) => a.date.localeCompare(b.date));
    const divs = dividends.get(entry.secid) ?? [];
    const config = {
      ...DEFAULT_BACKTEST_CONFIG,
      secid: entry.secid,
      isCrypto: false,
      useTotalReturn: opts.useTotalReturn,
      divTaxPct: opts.divTaxPct,
      cashYieldMode: opts.cashYieldMode,
      cashYieldPct: opts.cashYieldPct,
      useMacroRegimeFilter: opts.useMacroRegimeFilter,
    };
    const res = runProBacktest(sorted, TF, config, {}, divs, opts.cashYieldMode === "ruonia" ? ruonia : [], macroRegime);
    if (res.totalReturnMeta?.unadjustedSplitWarning) {
      const dates = res.totalReturnMeta.unadjustedSplitDates.join(", ");
      excluded.push({ ticker, sector: entry.sector, reason: `unadjustedSplitWarning: ${dates}` });
      continue;
    }
    included.push(rowFromResult(entry, ticker, sorted, res));
  }
  return { included, excluded };
}
/* ------------------------- Агрегаты и диагностический вердикт ------------------------- */
export interface Stat {
  median: number | null;
  q25: number | null;
  q75: number | null;
}

export type CrossSectionMetricKey =
  | "netPct" | "cagrPct" | "buyHoldPct" | "exposureMatchedPct" | "sharpe"
  | "sortino" | "maxDrawdownPct" | "buyHoldMaxDrawdownPct" | "calmarRatio" | "exposurePct" | "trades";

export interface CrossSectionHitRates {
  /** Net > B&H TR, % бумаг. */
  beatBuyHoldPct: number | null;
  /** Net > Exposure-Matched B&H, % бумаг. */
  beatExposureMatchedPct: number | null;
  /** Sharpe > 0, % бумаг. */
  sharpePositivePct: number | null;
  /** |MaxDD| < 0.6 × |B&H DD|, % бумаг. */
  ddUnder60Pct: number | null;
  /** OOS Net > 0 среди бумаг с OOS-сделками >= 10, % бумаг. */
  oosPositivePct: number | null;
  oosEligible: number;
}

export type CrossSectionVerdict = "strong_alpha" | "risk_reducer" | "no_edge";

export const CROSS_SECTION_VERDICT_LABELS: Readonly<Record<CrossSectionVerdict, string>> = {
  strong_alpha: "Сильная альфа",
  risk_reducer: "Риск-редуктор",
  no_edge: "Нет статистического преимущества",
};

export interface CrossSectionSummary {
  count: number;
  stats: Record<CrossSectionMetricKey, Stat>;
  hitRates: CrossSectionHitRates;
  verdict: CrossSectionVerdict;
}

/** Квантиль линейной интерполяцией (R type 7) по уже отсортированному массиву. */
function quantileSorted(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0]!;
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * frac;
}

function statOf(values: readonly (number | null)[]): Stat {
  const nums = values.filter((v): v is number => v !== null && Number.isFinite(v)).sort((a, b) => a - b);
  return { median: quantileSorted(nums, 0.5), q25: quantileSorted(nums, 0.25), q75: quantileSorted(nums, 0.75) };
}

function hitRate(rows: readonly CrossSectionRow[], predicate: (row: CrossSectionRow) => boolean | null): number | null {
  let eligible = 0;
  let hits = 0;
  for (const row of rows) {
    const ok = predicate(row);
    if (ok === null) continue;
    eligible += 1;
    if (ok) hits += 1;
  }
  return eligible > 0 ? (hits / eligible) * 100 : null;
}

function verdictFor(stats: Record<CrossSectionMetricKey, Stat>, hitRates: CrossSectionHitRates): CrossSectionVerdict {
  const sharpe = stats.sharpe.median;
  if (sharpe !== null && sharpe > ALPHA_SHARPE_MIN
    && hitRates.beatExposureMatchedPct !== null && hitRates.beatExposureMatchedPct >= ALPHA_EXPOSURE_HIT_MIN) {
    return "strong_alpha";
  }
  const dd = stats.maxDrawdownPct.median;
  const bhDd = stats.buyHoldMaxDrawdownPct.median;
  if (sharpe !== null && sharpe > 0 && dd !== null && bhDd !== null
    && Math.abs(dd) <= DD_TYPICAL_RATIO * Math.abs(bhDd)) {
    return "risk_reducer";
  }
  return "no_edge";
}

export function summarizeCrossSection(rows: readonly CrossSectionRow[]): CrossSectionSummary {
  const metrics: CrossSectionMetricKey[] = [
    "netPct", "cagrPct", "buyHoldPct", "exposureMatchedPct", "sharpe", "sortino",
    "maxDrawdownPct", "buyHoldMaxDrawdownPct", "calmarRatio", "exposurePct", "trades",
  ];
  const stats = {} as Record<CrossSectionMetricKey, Stat>;
  for (const key of metrics) stats[key] = statOf(rows.map((row) => row[key]));

  const oosEligible = rows.filter((row) => row.oosTrades >= MIN_OOS_TRADES && row.oosNetPct !== null);
  const hitRates: CrossSectionHitRates = {
    beatBuyHoldPct: hitRate(rows, (r) => (r.netPct === null || r.buyHoldPct === null ? null : r.netPct > r.buyHoldPct)),
    beatExposureMatchedPct: hitRate(rows, (r) =>
      (r.netPct === null || r.exposureMatchedPct === null ? null : r.netPct > r.exposureMatchedPct)),
    sharpePositivePct: hitRate(rows, (r) => (r.sharpe === null ? null : r.sharpe > 0)),
    ddUnder60Pct: hitRate(rows, (r) =>
      (r.maxDrawdownPct === null || r.buyHoldMaxDrawdownPct === null
        ? null : Math.abs(r.maxDrawdownPct) < DD_REDUCER_FRACTION * Math.abs(r.buyHoldMaxDrawdownPct))),
    oosPositivePct: oosEligible.length > 0
      ? (oosEligible.filter((r) => (r.oosNetPct ?? -Infinity) > 0).length / oosEligible.length) * 100
      : null,
    oosEligible: oosEligible.length,
  };
  return { count: rows.length, stats, hitRates, verdict: verdictFor(stats, hitRates) };
}
