/**
 * @fileoverview Pure synthetic macro ratios & spreads (docs/plan-synthetic-ratios.md §1A).
 * No DOM, no SQLite, no I/O — computes inner-joined daily series, 5Y stats
 * (percentileMidRank + sample z-score + neutral regime), and unit formatting.
 */

import type { ChartUnit, DailyCandle } from "./candles-aggregate";
import { formatDecimal } from "./format";
import { percentileMidRank } from "./indicators";
import { SYNTHETIC_SPECS, type SyntheticOp, type SyntheticSpec } from "./synthetic-specs";

export { SYNTHETIC_SPECS, type SyntheticOp, type SyntheticSpec } from "./synthetic-specs";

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
  regime: SyntheticRegime;
  regimeLabel: string;
  regimeNote: string;
  sampleCount: number;
  windowYearsActual: number;
  shortWindow: boolean;
  legs: string[];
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
  return clean < 0 ? `−${formatDecimal(Math.abs(clean))}` : formatDecimal(clean);
}

function buildCloseMap(series: DailyCandle[] | undefined): Map<string, number> | null {
  if (!series || series.length === 0) return null;
  const map = new Map<string, number>();
  for (const point of series) {
    if (Number.isFinite(point.close)) map.set(point.date, point.close);
  }
  return map.size > 0 ? map : null;
}

function evalSyntheticOp(op: SyntheticOp, values: number[]): number | null {
  const a = values[0];
  const b = values[1];
  if (a === undefined || b === undefined) return null;
  let result: number;
  if (op === "ratio") {
    if (a <= 0 || b <= 0 || Math.abs(b) <= SYNTHETIC_DIV_EPS) return null;
    result = a / b;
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
  const maps: Map<string, number>[] = [];
  for (const leg of spec.legs) {
    const map = buildCloseMap(legSeriesMap[leg]);
    if (!map) return [];
    maps.push(map);
  }
  const firstMap = maps[0];
  if (!firstMap) return [];
  const dates = [...firstMap.keys()].sort((a, b) => a.localeCompare(b));
  const out: DailyCandle[] = [];
  for (const date of dates) {
    const values: number[] = [];
    let complete = true;
    for (const map of maps) {
      const val = map.get(date);
      if (val === undefined) {
        complete = false;
        break;
      }
      values.push(val);
    }
    if (!complete) continue;
    const v = evalSyntheticOp(spec.op, values);
    if (v === null) continue;
    out.push({ date, open: v, high: v, low: v, close: v });
  }
  return out;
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
  },
): SyntheticStatsPayload {
  return {
    ...baseStats(spec),
    ...partial,
    percentile: null,
    zScore: null,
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
    });
  }

  const values = win.map((p) => p.close);
  const percentile = Number(percentileMidRank(values, last.close).toFixed(1));
  const mean = values.reduce((acc, x) => acc + x, 0) / values.length;
  const variance = values.reduce((acc, x) => acc + (x - mean) ** 2, 0) / (values.length - 1);
  const std = Math.sqrt(variance);
  const zScore = std > SYNTHETIC_STD_EPS ? Number(((last.close - mean) / std).toFixed(2)) : null;
  const cls = classifyRegime(spec, percentile);

  return {
    ...baseStats(spec),
    date: last.date,
    value: last.close,
    changeAbs,
    changePct,
    percentile,
    zScore,
    regime: cls.regime,
    regimeLabel: cls.label,
    regimeNote: cls.note,
    sampleCount,
    windowYearsActual,
    shortWindow: sampleCount < SYNTHETIC_FULL_WINDOW_POINTS,
  };
}
