/**
 * @fileoverview TD-29 / methodology §7.4: expanding-window walk-forward OOS and
 * the Deflated Sharpe Ratio (Bailey & López de Prado 2014). Pure functions,
 * deterministic, no DOM.
 *
 * Rule of §7.4: weights are calibrated on [0, t) and scored strictly on
 * [t, t+Δ) — parameter selection by in-sample Sharpe is forbidden, so the
 * candidate list must be fixed a priori by the caller.
 *
 * Data caveat (owner decision 04.12.2026): the sample covers 5 years and one
 * crisis (2022); every result carries the ONE_CRISIS_NOTE_RU label.
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import type { AssetClassId } from "./advisor-types";
import { dot, type Matrix } from "./portfolio-matrix";
import { ledoitWolfShrinkage } from "./portfolio-shrinkage";
import type { Weights } from "./portfolio-types";

export const WF_TRAIN_DAYS_MIN = 252;
export const WF_STEP_DAYS = 63;
const ANNUALIZATION_DAYS = 252;
const EULER_MASCHERONI = 0.577_215_664_9;

export const ONE_CRISIS_NOTE_RU =
  "Выборка: 5 лет дневных рядов, один кризис (2022); длиннее — данные не позволяют.";

export interface WalkCandidate {
  name: string;
  solve: (mu: number[], sigma: Matrix) => Weights;
}

export interface WalkForwardCandidateStat {
  name: string;
  oosObservations: number;
  annualReturn: number;
  annualVol: number;
  sharpeAnnual: number;
  maxDrawdown: number;
  deflatedSharpe: number;
}

export interface WalkForwardResult {
  steps: number;
  trainDaysMin: number;
  stepDays: number;
  totalDays: number;
  candidates: WalkForwardCandidateStat[];
  noteRu: string;
}

function normalCdf(x: number): number {
  // Abramowitz–Stegun 7.1.26 erf approximation, |eps| < 1.5e-7.
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.327_591_1 * z);
  const erf = 1 - (((((1.061_405_429 * t - 1.453_152_027) * t) + 1.421_413_741) * t
    - 0.284_496_736) * t + 0.254_829_592) * t * Math.exp(-z * z);
  return 0.5 * (1 + sign * erf);
}

/** Acklam's rational approximation of the standard normal inverse CDF. */
function normalInv(p: number): number {
  const a = [-3.969_683_028_665_376e1, 2.209_460_984_205_1e2, -2.759_285_104_469_687e2,
    1.383_577_518_672_69e2, -3.066_479_806_614_716e1, 2.506_628_277_459_239];
  const b = [-5.447_609_879_822_406e1, 1.615_858_368_580_409e2, -1.556_989_798_598_876e2,
    6.680_131_188_126_196e1, -1.328_068_155_288_572e1];
  const c = [-7.784_894_002_430_293e-3, -3.223_964_580_411_365e-1, -2.400_758_277_161_838,
    -2.549_732_539_343_734, 4.374_664_141_464_968, 2.938_163_982_982_83e1,
    2.710_930_762_038_433e2, 5.833_724_385_815_731e2];
  const d = [7.784_695_709_041_462e-3, 3.224_671_290_700_398e-1, 2.445_134_137_142_996,
    3.754_408_661_907_416];
  const pLow = 0.024_25;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!)
      / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p <= 1 - pLow) {
    const q = p - 0.5;
    const r = q * q;
    return (((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q
      / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!)
    / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
}

/**
 * DSR: probability that the true Sharpe exceeds zero after accounting for
 * `trials` tried configurations and the variance of their Sharpe estimates.
 * `sr`/`nObs` are daily-frequency OOS values. For a single trial SR0 = 0.
 * `kurt` is raw kurtosis (3 for a normal distribution), not excess — Bailey &
 * López de Prado (2014), eq. 2: 1 − skew·SR + ((kurt − 1)/4)·SR².
 */
export function deflatedSharpeRatio(
  sr: number,
  nObs: number,
  trials: number,
  trialsSharpeVar = 0,
  skew = 0,
  kurt = 3,
): number {
  if (!Number.isFinite(sr) || nObs < 2) return 0;
  let sr0 = 0;
  if (trials >= 2 && trialsSharpeVar > 0) {
    const m = trials;
    const gamma = EULER_MASCHERONI;
    sr0 = Math.sqrt(trialsSharpeVar)
      * ((1 - gamma) * normalInv(1 - 1 / m) + gamma * normalInv(1 - 1 / (m * Math.E)));
  }
  const inside = 1 - skew * sr + ((kurt - 1) / 4) * sr * sr;
  if (!(inside > 1e-12)) return 0;
  const denom = Math.sqrt(inside);
  return normalCdf(((sr - sr0) * Math.sqrt(nObs - 1)) / denom);
}

export function sampleMoments(values: number[]): { skew: number; kurt: number } {
  if (values.length < 4) return { skew: 0, kurt: 3 };
  const mu = mean(values);
  const sd = stdev(values, mu);
  if (sd <= 1e-12) return { skew: 0, kurt: 3 };
  let m3 = 0;
  let m4 = 0;
  for (const x of values) {
    const z = (x - mu) / sd;
    const z2 = z * z;
    m3 += z2 * z;
    m4 += z2 * z2;
  }
  return { skew: m3 / values.length, kurt: m4 / values.length };
}

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function stdev(values: number[], mu: number): number {
  if (values.length < 2) return 0;
  const variance = values.reduce((a, b) => a + (b - mu) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function maxDrawdown(series: number[]): number {
  let value = 1;
  let peak = 1;
  let worst = 0;
  for (const r of series) {
    value *= 1 + r;
    if (value > peak) peak = value;
    worst = Math.max(worst, (peak - value) / peak);
  }
  return worst;
}

/**
 * Expanding-window walk-forward. Series are aligned by tail (last value = most
 * recent); classes missing from `series` contribute zero returns. Weights are
 * re-calibrated on every step, never on the OOS slice itself.
 */
export interface WalkForwardOptions {
  trainDaysMin?: number;
  stepDays?: number;
  /** ISO-даты (YYYY-MM-DD), соответствующие столбцам series; используются для календарного CAGR. */
  dates?: string[];
  /** Дневной безрисковый ряд (по умолчанию series.money_market, если передан; иначе 0). */
  riskFreeSeries?: number[];
}

function resolveAnnualization(
  dates: string[] | undefined,
  total: number,
  train: number,
  oosLen: number,
): { years: number; obsPerYear: number } {
  const fallback = { years: oosLen / ANNUALIZATION_DAYS, obsPerYear: ANNUALIZATION_DAYS };
  if (!dates || dates.length < total) return fallback;
  const alignedDates = dates.slice(dates.length - total);
  const startMs = Date.parse(alignedDates[train - 1] ?? "");
  const endMs = Date.parse(alignedDates[total - 1] ?? "");
  const calendarDays = (endMs - startMs) / 86_400_000;
  if (!Number.isFinite(calendarDays) || calendarDays <= 0) return fallback;
  const years = calendarDays / 365.25;
  return { years, obsPerYear: oosLen / years };
}

function buildCandidateStat(
  name: string,
  oos: number[],
  rfOos: number[] | null,
  years: number,
  obsPerYear: number,
): { stat: WalkForwardCandidateStat; srDaily: number; excess: number[] } {
  const muOos = mean(oos);
  const sdOos = stdev(oos, muOos);
  const excess = rfOos ? oos.map((r, k) => r - (rfOos[k] ?? 0)) : oos;
  const muExcess = mean(excess);
  const sdExcess = stdev(excess, muExcess);
  const srDaily = sdExcess > 0 ? muExcess / sdExcess : 0;
  const grown = oos.reduce((acc, r) => acc * (1 + r), 1);
  return {
    stat: {
      name,
      oosObservations: oos.length,
      annualReturn: grown > 0 ? Math.pow(grown, 1 / years) - 1 : -1,
      annualVol: sdOos * Math.sqrt(obsPerYear),
      sharpeAnnual: srDaily * Math.sqrt(obsPerYear),
      maxDrawdown: maxDrawdown(oos),
      deflatedSharpe: 0,
    },
    srDaily,
    excess,
  };
}

export function walkForwardOos(
  series: Partial<Record<AssetClassId, number[]>>,
  candidates: WalkCandidate[],
  opts: WalkForwardOptions = {},
): WalkForwardResult {
  const train = opts.trainDaysMin ?? WF_TRAIN_DAYS_MIN;
  const step = opts.stepDays ?? WF_STEP_DAYS;
  const lengths = Object.values(series).map((rows) => rows?.length ?? 0);
  const total = lengths.length > 0 ? Math.min(...lengths) : 0;
  if (total <= train || candidates.length === 0) {
    return { steps: 0, trainDaysMin: train, stepDays: step, totalDays: total, candidates: [], noteRu: ONE_CRISIS_NOTE_RU };
  }
  const cols = ASSET_ORDER.map((id) => {
    const rows = series[id];
    return rows ? rows.slice(rows.length - total) : new Array<number>(total).fill(0);
  });

  const oosByCandidate = candidates.map(() => [] as number[]);
  let steps = 0;
  for (let t = train; t < total; t += step) {
    const next = Math.min(t + step, total);
    const trainRows: number[][] = [];
    for (let i = 0; i < t; i += 1) trainRows.push(cols.map((col) => col[i]!));
    const mu = cols.map((col) => mean(col.slice(0, t)));
    const sigma = ledoitWolfShrinkage(trainRows).ledoitWolf;
    for (let ci = 0; ci < candidates.length; ci += 1) {
      const weights = candidates[ci]!.solve(mu, sigma);
      for (let i = t; i < next; i += 1) {
        oosByCandidate[ci]!.push(dot(ASSET_ORDER.map((id) => weights[id] ?? 0), cols.map((col) => col[i]!)));
      }
    }
    steps += 1;
  }

  const oosLen = total - train;
  const rawRf = opts.riskFreeSeries ?? series.money_market;
  const rfCol = rawRf && rawRf.length >= total ? rawRf.slice(rawRf.length - total) : null;
  const rfOos = rfCol ? rfCol.slice(train, train + oosLen) : null;
  const { years, obsPerYear } = resolveAnnualization(opts.dates, total, train, oosLen);

  const built = oosByCandidate.map((oos, ci) =>
    buildCandidateStat(candidates[ci]!.name, oos, rfOos, years, obsPerYear));
  const n = built[0]?.stat.oosObservations ?? 0;
  const trialSharpes = built.map((b) => b.srDaily);
  const varSr = trialSharpes.length >= 2
    ? trialSharpes.reduce((a, s) => a + (s - mean(trialSharpes)) ** 2, 0) / (trialSharpes.length - 1)
    : 0;
  built.forEach(({ stat, srDaily, excess }) => {
    const moments = sampleMoments(excess);
    stat.deflatedSharpe = Number(deflatedSharpeRatio(
      srDaily, n, candidates.length, varSr, moments.skew, moments.kurt,
    ).toFixed(4));
  });
  return {
    steps,
    trainDaysMin: train,
    stepDays: step,
    totalDays: total,
    candidates: built.map((b) => b.stat),
    noteRu: ONE_CRISIS_NOTE_RU,
  };
}
