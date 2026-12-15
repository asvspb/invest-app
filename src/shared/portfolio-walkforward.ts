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
import { deflatedSharpeRatio, sampleMoments } from "./portfolio-dsr";

export { deflatedSharpeRatio, sampleMoments } from "./portfolio-dsr";

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function stdev(values: number[], mu: number): number {
  if (values.length < 2) return 0;
  const variance = values.reduce((a, b) => a + (b - mu) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}
import type { Weights } from "./portfolio-types";

export const WF_TRAIN_DAYS_MIN = 252;
export const WF_STEP_DAYS = 63;
const ANNUALIZATION_DAYS = 252;

export const ONE_CRISIS_NOTE_RU =
  "Выборка: 5 лет дневных рядов, один кризис (2022); длиннее — данные не позволяют.";

export interface WalkCandidate {
  name: string;
  solve: (mu: number[], sigma: Matrix, trainRows?: number[][]) => Weights;
}

export interface WalkForwardCandidateStat {
  name: string;
  oosObservations: number;
  annualReturn: number;
  annualVol: number;
  sharpeAnnual: number;
  maxDrawdown: number;
  deflatedSharpe: number;
  /** Среднегодовой односторонний оборот на ребалансировках (доля). */
  annualTurnover: number;
  /** Применённая издержка ребалансировки, б.п. за одну сторону. */
  costBps: number;
}

export interface WalkForwardResult {
  steps: number;
  trainDaysMin: number;
  stepDays: number;
  totalDays: number;
  candidates: WalkForwardCandidateStat[];
  noteRu: string;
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
  /**
   * Издержка ребалансировки на шаге, б.п. за одну сторону (дефолт 10 ≈ комиссия
   * + полспреда); 0 воспроизводит старый режим без издержек.
   */
  rebalanceCostBps?: number;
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
      annualTurnover: 0,
      costBps: 0,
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
  const turnoverByCandidate = candidates.map(() => 0);
  const costBps = opts.rebalanceCostBps ?? 10;
  let steps = 0;
  // Дрейф весов свой у каждого кандидата — чужие дрейфы не являются их оборотом.
  const driftedByCandidate: Array<number[] | null> = candidates.map(() => null);
  for (let t = train; t < total; t += step) {
    const next = Math.min(t + step, total);
    const trainRows: number[][] = [];
    for (let i = 0; i < t; i += 1) trainRows.push(cols.map((col) => col[i]!));
    const mu = cols.map((col) => mean(col.slice(0, t)));
    const sigma = ledoitWolfShrinkage(trainRows).ledoitWolf;
    for (let ci = 0; ci < candidates.length; ci += 1) {
      const weights = candidates[ci]!.solve(mu, sigma, trainRows);
      const w = ASSET_ORDER.map((id) => weights[id] ?? 0);
      // §3.5: издержка ребалансировки — полуоборот от дрейфовавших весов к новым,
      // списывается мультипликативно в первый день шага. Первый шаг — без входного оборота.
      const drifted = driftedByCandidate[ci];
      let cost = 0;
      if (drifted) {
        const turnover = drifted.reduce(
          (sum, value, j) => sum + Math.abs((w[j] ?? 0) - (value ?? 0)), 0,
        ) / 2;
        turnoverByCandidate[ci]! += turnover;
        cost = turnover * (costBps / 10_000);
      }
      // §3.5 (P0): дрейф весов накапливается внутри шага — иначе на следующем
      // ребалансе учитывается только последний день и оборот занижен.
      let curW = [...w];
      for (let i = t; i < next; i += 1) {
        const row = cols.map((col) => col[i]!);
        const gross = dot(curW, row);
        const net = i === t && cost > 0 ? (1 + gross) * (1 - cost) - 1 : gross;
        oosByCandidate[ci]!.push(net);
        const rp = 1 + gross;
        if (rp > 0) {
          curW = curW.map((weight, j) => (weight * (1 + (row[j] ?? 0))) / rp);
        }
      }
      driftedByCandidate[ci] = curW;
    }
    steps += 1;
  }

  const oosLen = total - train;
  const rawRf = opts.riskFreeSeries ?? series.money_market;
  const rfCol = rawRf && rawRf.length >= total ? rawRf.slice(rawRf.length - total) : null;
  const rfOos = rfCol ? rfCol.slice(train, train + oosLen) : null;
  const { years, obsPerYear } = resolveAnnualization(opts.dates, total, train, oosLen);

  const built = oosByCandidate.map((oos, ci) => {
    const entry = buildCandidateStat(candidates[ci]!.name, oos, rfOos, years, obsPerYear);
    entry.stat.annualTurnover = Number((
      turnoverByCandidate[ci]! / Math.max(years, 1e-6)
    ).toFixed(4));
    entry.stat.costBps = costBps;
    return entry;
  });
  const n = built[0]?.stat.oosObservations ?? 0;
  const trialSharpes = built.map((b) => b.srDaily);
  const varSr = trialSharpes.length >= 2
    ? trialSharpes.reduce((a, s) => a + (s - mean(trialSharpes)) ** 2, 0) / (trialSharpes.length - 1)
    : 0;
  built.forEach((entry) => {
    const moments = sampleMoments(entry.excess);
    entry.stat.deflatedSharpe = Number(deflatedSharpeRatio(
      entry.srDaily, n, candidates.length, varSr, moments.skew, moments.kurt,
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