/**
 * @fileoverview RMLI Этап R1A: корреляции (Пирсон/Спирмен), HAC Newey–West
 * с барлеттовскими весами, эффективная выборка Бретертона, стационарный
 * блочный пермутационный тест Политиса–Романо, поправки BH/BY-FDR и
 * генератор Purged Walk-Forward фолдов без утечки перекрытия.
 */

import type { PurgedFold } from "./rmli-types";

const MIN_PAIRS = 30;
const VARIANCE_FLOOR = 1e-12;
const NW_VARIANCE_FLOOR = 1e-18;
const NEFF_FLOOR = 4;
const DEFAULT_PERMUTATIONS = 400;
const EMBARGO_DEFAULT_OBS = 5;

export interface HacRegressionStat {
  sampleN: number; effectiveN: number; pearsonR: number;
  spearmanIc: number; hacTStat: number; hacPValue: number;
}

const mean = (values: readonly number[]): number => values.reduce((acc, v) => acc + v, 0) / values.length;


function pearsonOf(xs: readonly number[], ys: readonly number[]): number {
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < xs.length; i += 1) {
    const dx = xs[i]! - mx, dy = ys[i]! - my;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }
  return sxx <= VARIANCE_FLOOR || syy <= VARIANCE_FLOOR ? 0 : sxy / Math.sqrt(sxx * syy);
}

function ranksWithTies(values: readonly number[]): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(values.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]!.v === order[i]!.v) j += 1;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k += 1) ranks[order[k]!.i] = avg; // средний ранг при ties
    i = j + 1;
  }
  return ranks;
}

function spearmanOf(xs: readonly number[], ys: readonly number[]): number {
  return pearsonOf(ranksWithTies(xs), ranksWithTies(ys));
}

/** erfc(x) по Abramowitz–Stegun 7.1.26 (erfc-форма, погрешность ≤ 1.5e-7). */
function erfcAandS(x: number): number {
  const AS_P = 0.3275911;
  const t = 1 / (1 + AS_P * x);
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741, a4 = -1.453152027, a5 = 1.061405429;
  const poly = t * (a1 + t * (a2 + t * (a3 + t * (a4 + t * a5))));
  return poly * Math.exp(-x * x);
}

/** Φ(z) через erfc: точный нормальный CDF (A&S 7.1.26, x = |z|/√2). */
export function normalCdf(z: number): number {
  const erfc = erfcAandS(Math.abs(z) / Math.SQRT2);
  return z >= 0 ? 1 - 0.5 * erfc : 0.5 * erfc;
}

/** Двустороннее p: P(|Z| > |z|) = 2Φ(−|z|) = erfc(|z|/√2). */
export function normalTwoSidedP(z: number): number {
  return Math.min(1, Math.max(0, erfcAandS(Math.abs(z) / Math.SQRT2)));
}

function lagAutocorr(xs: readonly number[], mx: number, lag: number): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i += 1) {
    const dx = xs[i]! - mx;
    if (i >= lag) num += dx * (xs[i - lag]! - mx);
    den += dx * dx;
  }
  return den <= VARIANCE_FLOOR ? 0 : num / den;
}

/** Детерминированный PRNG (100% воспроизводимость тестов, никакого Math.random). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}


function pairSample(
  xRaw: ReadonlyArray<number | null>,
  yRaw: ReadonlyArray<number | null>,
): { xs: number[]; ys: number[] } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < Math.min(xRaw.length, yRaw.length); i += 1) {
    const xv = xRaw[i];
    const yv = yRaw[i];
    if (xv !== null && xv !== undefined && yv !== null && yv !== undefined
      && Number.isFinite(xv) && Number.isFinite(yv)) {
      xs.push(xv);
      ys.push(yv);
    }
  }
  return { xs, ys };
}

/** HAC-статистика регрессии y на константу и x; n < MIN_PAIRS → null-метрики. */
export function computeHacRegressionStat(
  xRaw: ReadonlyArray<number | null>,
  yRaw: ReadonlyArray<number | null>,
  horizonDays: number,
): HacRegressionStat | null {
  const { xs, ys } = pairSample(xRaw, yRaw);
  const n = xs.length;
  if (n < MIN_PAIRS) return null;
  const mx = mean(xs);
  const my = mean(ys);
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i += 1) {
    sxx += (xs[i]! - mx) ** 2;
    sxy += (xs[i]! - mx) * (ys[i]! - my);
  }
  const beta = sxx <= VARIANCE_FLOOR ? 0 : sxy / sxx;
  const u: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i]! - mx;
    const e = ys[i]! - my - beta * dx;
    u.push(dx * e);
  }
  const bigL = Math.min(horizonDays, Math.floor(n / 3));
  let sNw = 0;
  for (let i = 0; i < n; i += 1) sNw += u[i]! * u[i]!;
  for (let ell = 1; ell <= bigL; ell += 1) {
    let cov = 0;
    for (let k = ell; k < n; k += 1) cov += u[k]! * u[k - ell]!;
    sNw += 2 * (1 - ell / (bigL + 1)) * cov;
  }
  const se = Math.sqrt(Math.max(sNw, NW_VARIANCE_FLOOR)) / Math.max(sxx, VARIANCE_FLOOR);
  const tStat = beta / Math.max(se, NW_VARIANCE_FLOOR);
  // Эффективный размер выборки Бретертона: сумма по всем лагам 1..L.
  let rhoSum = 0;
  for (let ell = 1; ell <= bigL; ell += 1) {
    const rhoX = lagAutocorr(xs, mx, ell);
    const rhoY = lagAutocorr(ys, my, ell);
    rhoSum += (1 - ell / n) * Math.max(0, rhoX * rhoY);
  }
  const denom = 1 + 2 * rhoSum;
  const effectiveN = Math.min(n, Math.max(NEFF_FLOOR, n / denom));
  return {
    sampleN: n, effectiveN,
    pearsonR: pearsonOf(xs, ys), spearmanIc: spearmanOf(xs, ys),
    hacTStat: tStat, hacPValue: normalTwoSidedP(tStat),
  };
}

/**
 * Стационарный блочный пермутационный тест Политиса–Романо: y* пересобирается
 * блоками по кольцу (вероятность нового старта 1/h), p = (1 + #{|IC*| >= |IC|}) / (B + 1).
 */
export function stationaryBlockPermutationPValue(
  xRaw: ReadonlyArray<number | null>,
  yRaw: ReadonlyArray<number | null>,
  blockSize: number,
  permutations = DEFAULT_PERMUTATIONS,
  seed = 20221231,
): number | null {
  const { xs, ys } = pairSample(xRaw, yRaw);
  if (xs.length < MIN_PAIRS || blockSize < 1) return null;
  const observed = Math.abs(spearmanOf(xs, ys));
  const rng = mulberry32(seed);
  const n = ys.length;
  let exceed = 0;
  for (let b = 0; b < permutations; b += 1) {
    const star: number[] = [];
    let idx = Math.floor(rng() * n);
    star.push(ys[idx]!);
    while (star.length < n) {
      if (rng() < 1 / blockSize) idx = Math.floor(rng() * n);
      else idx = (idx + 1) % n;
      star.push(ys[idx]!);
    }
    if (Math.abs(spearmanOf(xs, star)) >= observed) exceed += 1;
  }
  return (1 + exceed) / (permutations + 1);
}

function cumulativeMinimum(pairs: ReadonlyArray<{ p: number; m: number }>, factor: number): number[] {
  const q = new Array<number>(pairs.length).fill(1);
  let running = 1;
  for (let k = pairs.length - 1; k >= 0; k -= 1) {
    const item = pairs[k]!;
    // q_(k) = min over m >= k of min(1, factor * p_(m) / m), factor = M (BH) или M·H_M (BY).
    running = Math.min(running, Math.min(1, (item.p * factor) / item.m));
    q[k] = running;
  }
  return q;
}

function applyStepUpFdr(
  pValues: ReadonlyArray<number | null>,
  harmonicFactor: (m: number) => number,
): Array<number | null> {
  const indexed: Array<{ p: number; m: number; orig: number }> = [];
  for (let i = 0; i < pValues.length; i += 1) {
    const p = pValues[i];
    if (p !== null && p !== undefined && Number.isFinite(p) && p >= 0 && p <= 1) {
      indexed.push({ p, m: 0, orig: i });
    }
  }
  const M = indexed.length;
  const factor = harmonicFactor(M);
  const sorted = [...indexed]
    .sort((a, b) => a.p - b.p)
    .map((item, rank) => ({ p: item.p, m: rank + 1, orig: item.orig }));
  const qSorted = cumulativeMinimum(sorted, factor);
  const out: Array<number | null> = pValues.map(() => null);
  for (let k = 0; k < sorted.length; k += 1) {
    out[sorted[k]!.orig] = qSorted[k]!;
  }
  return out;
}

/** Benjamini–Hochberg: q(k) = min over m>=k of min(1, M/m * p(m)). */
export function applyBhFdr(pValues: ReadonlyArray<number | null>): Array<number | null> {
  return applyStepUpFdr(pValues, (m) => m);
}

/** Benjamini–Yekutieli (устойчива к произвольной зависимости тестов). */
export function applyByFdr(pValues: ReadonlyArray<number | null>): Array<number | null> {
  return applyStepUpFdr(pValues, (m) => {
    let h = 0;
    for (let j = 1; j <= m; j += 1) h += 1 / j;
    return m * h;
  });
}

export interface PurgedWalkForwardParams {
  totalObs: number; horizonDays: number; minTrainObs: number; stepObs: number;
  embargoObs?: number; mode?: "expanding" | "rolling"; rollingTrainObs?: number;
}

/**
 * Инвариант утечки: для каждого train-индекса s обязано выполняться
 * s + horizonDays <= testStart (purge = ровно horizonDays точек перед тестом).
 */
export function buildPurgedWalkForwardSplits(params: PurgedWalkForwardParams): PurgedFold[] {
  const embargo = params.embargoObs ?? EMBARGO_DEFAULT_OBS;
  const mode = params.mode ?? "expanding";
  const folds: PurgedFold[] = [];
  let testStart = params.minTrainObs, foldIndex = 0;
  while (testStart < params.totalObs) {
    const testEnd = Math.min(testStart + params.stepObs, params.totalObs);
    const purgeBoundary = testStart - params.horizonDays;
    const trainEnd = Math.max(0, purgeBoundary);
    const trainStart = mode === "rolling" && params.rollingTrainObs !== undefined
      ? Math.max(0, trainEnd - params.rollingTrainObs) : 0;
    const trainIndices: number[] = [];
    for (let s = trainStart; s < trainEnd; s += 1) trainIndices.push(s);
    const testIndices: number[] = [];
    for (let t = testStart; t < testEnd; t += 1) testIndices.push(t);
    const purgedCount = params.horizonDays <= testStart ? params.horizonDays : Math.max(0, testStart);
    const embargoedCount = Math.min(embargo, params.totalObs - testEnd);
    if (trainIndices.length >= params.minTrainObs - params.horizonDays && testIndices.length > 0) {
      folds.push({ foldIndex, trainIndices, testIndices, purgedCount, embargoedCount });
      foldIndex += 1;
    }
    testStart += params.stepObs;
  }
  return folds;
}
