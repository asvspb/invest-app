/**
 * @fileoverview Pure synthetic macro ratios & spreads (docs/plan-synthetic-ratios.md §1A).
 * No DOM, no SQLite — daily series (join в synthetic-join.ts), 5Y stats, unit formatting.
 */

import type { ChartUnit, DailyCandle } from "./candles-aggregate";
import { percentileMidRank } from "./indicators";
import { computeSyntheticQuantiles } from "./synthetic-quantiles";
import { alignSyntheticLegs } from "./synthetic-join";
import { SYNTHETIC_SPECS, type SyntheticOp, type SyntheticSpec } from "./synthetic-specs";

export { SYNTHETIC_SPECS, type SyntheticLevelZone, type SyntheticOp, type SyntheticSpec } from "./synthetic-specs";

export const GRAMS_PER_TROY_OZ = 31.1034768;
export const SYNTHETIC_DIV_EPS = 1e-12;
export const SYNTHETIC_STD_EPS = 1e-12;
export const SYNTHETIC_STATS_WINDOW_DAYS = 1826;
export const SYNTHETIC_MIN_STATS_POINTS = 60;
export const SYNTHETIC_FULL_WINDOW_POINTS = 504;

const MS_PER_DAY = 86_400_000;
const MS_PER_YEAR = 365.25 * MS_PER_DAY;

const REGIME_P_EXTREME_LOW = 10;
const REGIME_P_LOW = 25;
const REGIME_P_HIGH = 75;
const REGIME_P_EXTREME_HIGH = 90;

export type SyntheticRegime =
  | "extreme_low"
  | "low"
  | "normal"
  | "high"
  | "extreme_high"
  | "insufficient";

export interface SyntheticStatsPayload {
  ticker: string;
  label: string;
  shortLabel: string;
  formulaText: string;
  unit: ChartUnit;
  unitHint: string;
  precision: 2 | 3;
  date: string;
  value: number | null;
  changeAbs: number | null;
  changePct: number | null;
  percentile: number | null;
  zScore: number | null;
  /** 5Y-квантили (Type-7), то же окно, что percentile/zScore; null при малой истории. */
  p10: number | null;
  p50: number | null;
  p90: number | null;
  regime: SyntheticRegime;
  regimeLabel: string;
  regimeNote: string;
  sampleCount: number;
  windowYearsActual: number;
  shortWindow: boolean;
  legs: string[];
  levelLabel?: string;
}

const SPEC_BY_TICKER = new Map(SYNTHETIC_SPECS.map((spec) => [spec.ticker, spec]));

export function getSyntheticSpec(ticker: string): SyntheticSpec | null {
  return SPEC_BY_TICKER.get(ticker) ?? null;
}

export function isSyntheticTicker(ticker: string): boolean {
  return SPEC_BY_TICKER.has(ticker);
}

export function isSyntheticNegativeAllowed(ticker: string): boolean {
  return SPEC_BY_TICKER.get(ticker)?.allowsNegative === true;
}

/** Уровневая подпись по декларативным зонам п.п.; без levelZones или нечислового значения — undefined. */
export function resolveLevelLabel(spec: SyntheticSpec, value: number): string | undefined {
  if (!spec.levelZones || !Number.isFinite(value)) return undefined;
  for (const zone of spec.levelZones) {
    if ((zone.lt !== undefined && value < zone.lt) || (zone.lte !== undefined && value <= zone.lte)) return zone.label;
    if (zone.lt === undefined && zone.lte === undefined) return zone.label;
  }
  return undefined;
}

function normalizeZero(value: number, precision: number): number {
  const factor = 10 ** precision;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function formatChartUnitValue(
  value: number,
  unit: ChartUnit,
  precision = 2,
): string {
  if (!Number.isFinite(value)) return "—";
  const clean = normalizeZero(value, precision);
  const absFormatted = Math.abs(clean).toFixed(precision);
  const sign = clean < 0 ? "−" : "";
  if (unit === "%") return `${sign}${absFormatted} %`;
  if (unit === "п.п.") return `${sign}${absFormatted} п.п.`;
  if (unit === "г") return `${sign}${absFormatted} г`;
  const [intPart = "0", fracPart] = absFormatted.split(".");
  const withSep = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${sign}${fracPart !== undefined ? `${withSep}.${fracPart}` : withSep}`;
}

function evalSyntheticOp(op: SyntheticOp, values: number[], scale = 1): number | null {
  const a = values[0];
  const b = values[1];
  if (a === undefined || b === undefined) return null;
  let result: number;
  if (op === "ratio") {
    if (a <= 0 || b <= 0 || Math.abs(b) <= SYNTHETIC_DIV_EPS) return null;
    result = (a / b) * scale;
  } else if (op === "product") {
    if (a <= 0 || b <= 0) return null;
    result = a * b;
  } else if (op === "spread") {
    result = a - b;
  } else {
    const c = values[2];
    if (c === undefined || a <= 0 || b <= 0 || c <= 0) return null;
    const denom = (b * c) / GRAMS_PER_TROY_OZ;
    if (denom <= SYNTHETIC_DIV_EPS) return null;
    result = a / denom;
  }
  return Number.isFinite(result) ? result : null;
}

export function computeSyntheticDailySeries(
  spec: SyntheticSpec,
  legSeriesMap: Record<string, DailyCandle[] | undefined>,
): DailyCandle[] {
  const out: DailyCandle[] = [];
  for (const row of alignSyntheticLegs(spec, legSeriesMap)) {
    const v = evalSyntheticOp(spec.op, row.values, spec.scale ?? 1);
    if (v === null) continue;
    out.push({ date: row.date, open: v, high: v, low: v, close: v });
  }
  return out;
}

/**
 * Two-pass sample z-score (N−1). useLog=true (multiplicative ratios): z over ln(x) —
 * antisymmetric under fraction inversion, scale invariant; non-positive points filtered.
 * Null on too few points, non-positive target or zero std.
 */
export function computeSampleZScore(
  values: number[],
  lastValue: number,
  useLog: boolean,
): number | null {
  let xs: number[];
  let target: number;
  if (useLog) {
    if (lastValue <= SYNTHETIC_DIV_EPS) return null;
    const positive = values.filter((x) => x > SYNTHETIC_DIV_EPS);
    if (positive.length < SYNTHETIC_MIN_STATS_POINTS) return null;
    xs = positive.map(Math.log);
    target = Math.log(lastValue);
  } else {
    xs = values;
    target = lastValue;
  }
  const mean = xs.reduce((acc, x) => acc + x, 0) / xs.length;
  const std = Math.sqrt(xs.reduce((acc, x) => acc + (x - mean) ** 2, 0) / (xs.length - 1));
  if (std <= SYNTHETIC_STD_EPS) return null;
  return Number(((target - mean) / std).toFixed(2));
}

function classifyRegime(
  spec: SyntheticSpec,
  percentile: number,
): { regime: SyntheticRegime; label: string; note: string } {
  if (percentile < REGIME_P_EXTREME_LOW) {
    return { regime: "extreme_low", label: "Экстремум ↓", note: spec.regimeNotes.low };
  }
  if (percentile < REGIME_P_LOW) {
    return { regime: "low", label: "Низко", note: spec.regimeNotes.low };
  }
  if (percentile <= REGIME_P_HIGH) {
    return { regime: "normal", label: "Норма", note: spec.regimeNotes.normal };
  }
  if (percentile <= REGIME_P_EXTREME_HIGH) {
    return { regime: "high", label: "Высоко", note: spec.regimeNotes.high };
  }
  return { regime: "extreme_high", label: "Экстремум ↑", note: spec.regimeNotes.high };
}

function baseStats(spec: SyntheticSpec) {
  return {
    ticker: spec.ticker,
    label: spec.label,
    shortLabel: spec.shortLabel,
    formulaText: spec.formulaText,
    unit: spec.unit,
    unitHint: spec.unitHint,
    precision: spec.precision,
    legs: [...spec.legs],
  };
}

function insufficientStats(
  spec: SyntheticSpec,
  partial: {
    date: string;
    value: number | null;
    changeAbs: number | null;
    changePct: number | null;
    regimeLabel: string;
    sampleCount: number;
    windowYearsActual: number;
    levelLabel?: string;
  },
): SyntheticStatsPayload {
  return {
    ...baseStats(spec),
    ...partial,
    percentile: null,
    zScore: null,
    p10: null,
    p50: null,
    p90: null,
    regime: "insufficient",
    regimeNote: "",
    shortWindow: true,
  };
}

export function computeSyntheticStats(
  spec: SyntheticSpec,
  dailyPoints: DailyCandle[],
): SyntheticStatsPayload {
  const last = dailyPoints.at(-1);
  if (!last) {
    return insufficientStats(spec, {
      date: "", value: null, changeAbs: null, changePct: null,
      regimeLabel: "Нет данных", sampleCount: 0, windowYearsActual: 0,
    });
  }
  const prev = dailyPoints.at(-2);
  const changeAbs = prev ? last.close - prev.close : null;
  const changePct =
    !spec.allowsNegative && prev && prev.close > SYNTHETIC_DIV_EPS
      ? (last.close / prev.close - 1) * 100
      : null;
  const levelLabel = resolveLevelLabel(spec, last.close);

  const lastMs = Date.parse(`${last.date}T00:00:00Z`);
  const cutoff = new Date(lastMs - SYNTHETIC_STATS_WINDOW_DAYS * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
  const win = dailyPoints.filter((p) => p.date >= cutoff);
  const sampleCount = win.length;
  const firstWinMs = win[0] ? Date.parse(`${win[0].date}T00:00:00Z`) : lastMs;
  const windowYearsActual = Number(((lastMs - firstWinMs) / MS_PER_YEAR).toFixed(1));

  if (sampleCount < SYNTHETIC_MIN_STATS_POINTS) {
    return insufficientStats(spec, {
      date: last.date, value: last.close, changeAbs, changePct,
      regimeLabel: "Мало истории", sampleCount, windowYearsActual,
      ...(levelLabel ? { levelLabel } : {}),
    });
  }

  const values = win.map((p) => p.close);
  const quantiles = computeSyntheticQuantiles(values, SYNTHETIC_MIN_STATS_POINTS);
  const percentile = Number(percentileMidRank(values, last.close).toFixed(1));
  const zScore = computeSampleZScore(values, last.close, !spec.allowsNegative);
  const cls = classifyRegime(spec, percentile);

  return {
    ...baseStats(spec),
    date: last.date,
    value: last.close,
    changeAbs,
    changePct,
    percentile,
    zScore,
    ...quantiles,
    regime: cls.regime,
    regimeLabel: cls.label,
    regimeNote: cls.note,
    sampleCount,
    windowYearsActual,
    shortWindow: sampleCount < SYNTHETIC_FULL_WINDOW_POINTS,
    ...(levelLabel ? { levelLabel } : {}),
  };
}
