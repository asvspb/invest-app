/**
 * @fileoverview Constrained Equal Risk Contribution (ERC) solver via Spinu's CCD
 * and active-set scaling bisection so free assets preserve equal risk contributions.
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import type { Matrix } from "./portfolio-matrix";
import { projectCappedSimplex, type Bounds } from "./portfolio-projection";
import { MARKET_INDICES, extractMarketSigma } from "./portfolio-presets";
import type { Weights } from "./portfolio-types";

const ERC_MAX_ITERS = 400;
const ERC_TOL = 1e-10;
const MIN_VARIANCE = 1e-12;
const ACTIVE_SET_MAX_ITERS = 20;
const SCALE_BISECT_ITERS = 45;
const BOUND_EPS = 1e-9;

function toWeights(vector: number[], fixedDepositsWeight = 0): Weights {
  const weights = {} as Weights;
  for (const id of ASSET_ORDER) weights[id] = 0;
  const marketScale = 1 - fixedDepositsWeight;
  MARKET_INDICES.forEach((assetIndex, i) => {
    weights[ASSET_ORDER[assetIndex]!] = (vector[i] ?? 0) * marketScale;
  });
  weights.bank_deposits = fixedDepositsWeight;
  return weights;
}

function normalize(vector: number[]): number[] {
  const sum = vector.reduce((acc, value) => acc + Math.max(0, value), 0);
  if (sum <= 0) return vector.map(() => 1 / Math.max(1, vector.length));
  return vector.map((value) => Math.max(0, value) / sum);
}

function spinuUnconstrained(sigma: Matrix, budgets: number[]): number[] {
  const n = sigma.length;
  const y = new Array<number>(n).fill(1);
  let previous = normalize(y);
  for (let iter = 0; iter < ERC_MAX_ITERS; iter += 1) {
    for (let i = 0; i < n; i += 1) {
      const budget = budgets[i] ?? 0;
      if (budget <= 0) {
        y[i] = 0;
        continue;
      }
      const row = sigma[i] ?? [];
      let a = 0;
      for (let j = 0; j < n; j += 1) {
        if (j !== i) a += (row[j] ?? 0) * (y[j] ?? 0);
      }
      const diagonal = Math.max(MIN_VARIANCE, row[i] ?? 0);
      const root = Math.sqrt(a * a + 4 * diagonal * budget);
      const next = a >= 0 ? (2 * budget) / (a + root) : (root - a) / (2 * diagonal);
      y[i] = Math.max(MIN_VARIANCE, next);
    }
    const normalized = normalize(y);
    const delta = Math.max(...normalized.map((value, i) => Math.abs(value - (previous[i] ?? 0))));
    previous = normalized;
    if (delta < 1e-12) break;
  }
  return normalize(y);
}

function solveFreeForScale(
  sigma: Matrix,
  budgets: number[],
  baseWeights: number[],
  freeIdx: number[],
  freeMass: number,
  scaleC: number,
): { weights: number[]; sumFree: number } {
  const n = sigma.length;
  const w = [...baseWeights];
  const init = freeIdx.length > 0 ? freeMass / freeIdx.length : 0;
  for (const idx of freeIdx) w[idx] = init;

  for (let iter = 0; iter < ERC_MAX_ITERS; iter += 1) {
    let maxDelta = 0;
    for (const i of freeIdx) {
      const row = sigma[i] ?? [];
      let a = 0;
      for (let j = 0; j < n; j += 1) {
        if (j !== i) a += (row[j] ?? 0) * (w[j] ?? 0);
      }
      const diagonal = Math.max(MIN_VARIANCE, row[i] ?? 0);
      const rhs = scaleC * (budgets[i] ?? 0);
      const root = Math.sqrt(a * a + 4 * diagonal * rhs);
      const next = Math.max(
        MIN_VARIANCE,
        a >= 0 ? (2 * rhs) / (a + root) : (root - a) / (2 * diagonal),
      );
      maxDelta = Math.max(maxDelta, Math.abs(next - (w[i] ?? 0)));
      w[i] = next;
    }
    if (maxDelta < ERC_TOL) break;
  }
  const sumFree = freeIdx.reduce((acc, idx) => acc + (w[idx] ?? 0), 0);
  return { weights: w, sumFree };
}

function solveErcBounded(sigma: Matrix, budgets: number[], bounds: Bounds): number[] {
  const n = sigma.length;
  const lowSum = bounds.low.reduce((acc, value) => acc + value, 0);
  const highSum = bounds.high.reduce((acc, value) => acc + value, 0);
  if (lowSum > 1 + BOUND_EPS || highSum < 1 - BOUND_EPS) {
    return projectCappedSimplex(spinuUnconstrained(sigma, budgets), bounds);
  }

  const pinned = new Array<number>(n).fill(0);
  const w = new Array<number>(n).fill(1 / Math.max(1, n));
  for (let i = 0; i < n; i += 1) {
    const low = bounds.low[i] ?? 0;
    const high = bounds.high[i] ?? 1;
    if ((budgets[i] ?? 0) <= 0) {
      w[i] = low;
      pinned[i] = -1;
    } else if (high - low <= BOUND_EPS) {
      w[i] = low;
      pinned[i] = 1;
    }
  }

  for (let step = 0; step < ACTIVE_SET_MAX_ITERS; step += 1) {
    const freeIdx: number[] = [];
    let fixedSum = 0;
    for (let i = 0; i < n; i += 1) {
      if (pinned[i] === 0) freeIdx.push(i);
      else fixedSum += w[i] ?? 0;
    }
    const freeMass = 1 - fixedSum;
    if (freeIdx.length === 0 || freeMass <= BOUND_EPS) break;

    let lo = 1e-14;
    let hi = 1;
    while (hi < 1e6 && solveFreeForScale(sigma, budgets, w, freeIdx, freeMass, hi).sumFree < freeMass) {
      hi *= 2;
    }
    for (let b = 0; b < SCALE_BISECT_ITERS; b += 1) {
      const mid = (lo + hi) / 2;
      if (solveFreeForScale(sigma, budgets, w, freeIdx, freeMass, mid).sumFree < freeMass) lo = mid;
      else hi = mid;
    }
    const candidate = solveFreeForScale(sigma, budgets, w, freeIdx, freeMass, (lo + hi) / 2).weights;

    let changed = false;
    for (const i of freeIdx) {
      const high = bounds.high[i] ?? 1;
      const low = bounds.low[i] ?? 0;
      if ((candidate[i] ?? 0) > high + BOUND_EPS) {
        w[i] = high;
        pinned[i] = 1;
        changed = true;
      } else if ((candidate[i] ?? 0) < low - BOUND_EPS) {
        w[i] = low;
        pinned[i] = -1;
        changed = true;
      }
    }
    if (!changed) {
      for (const i of freeIdx) w[i] = candidate[i] ?? 0;
      break;
    }
  }

  const total = w.reduce((acc, value) => acc + value, 0);
  const outOfBox = w.some((v, i) => v < (bounds.low[i] ?? 0) - 1e-6 || v > (bounds.high[i] ?? 1) + 1e-6);
  return Math.abs(total - 1) > 1e-6 || outOfBox ? projectCappedSimplex(w, bounds) : w;
}

/** ERC over the 6 market classes; bank_deposits stays fixed at 0 by default. */
export function solveErc(
  sigma: Matrix,
  riskBudgets?: number[],
  bounds?: Bounds,
  fixedDepositsWeight = 0,
): Weights {
  const sigmaMarket = extractMarketSigma(sigma);
  const n = sigmaMarket.length;
  const raw = riskBudgets
    ? MARKET_INDICES.map((index) => riskBudgets[index] ?? 0)
    : new Array<number>(n).fill(1 / Math.max(1, n));
  const sum = raw.reduce((acc, value) => acc + value, 0) || 1;
  const budgets = raw.map((value) => value / sum);
  const marketScale = Math.max(1e-12, 1 - fixedDepositsWeight);
  const marketBounds: Bounds | undefined = bounds
    ? {
      low: MARKET_INDICES.map((index) => (bounds.low[index] ?? 0) / marketScale),
      high: MARKET_INDICES.map((index) => (bounds.high[index] ?? 1) / marketScale),
    }
    : undefined;
  const vector = marketBounds
    ? solveErcBounded(sigmaMarket, budgets, marketBounds)
    : spinuUnconstrained(sigmaMarket, budgets);
  return toWeights(vector, fixedDepositsWeight);
}
