/**
 * @fileoverview Robust portfolio optimizers (methodology §7): ERC (Spinu CCD), HRP
 * (López de Prado), projected minimum-CVaR with Dykstra constraints, and bootstrap
 * weight bands. Pure functions, deterministic, no dependencies.
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import {
  correlationFromCovariance,
  quantile,
  regularize,
  sampleCovariance,
  type Matrix,
} from "./portfolio-matrix";
import {
  projectBounds,
  projectDykstra,
  projectSimplex,
  type Bounds,
} from "./portfolio-projection";
import { solveMinCvarVector } from "./portfolio-cvar";
import { mulberry32 } from "./portfolio-stress";
import type { Allocation } from "./advisor-types";
import type { OptimizerResult, Weights } from "./portfolio-types";

export {
  BOUND_TOL,
  DYKSTRA_TOL,
  MAX_DYKSTRA_ITERS,
  WEIGHT_SUM_TOL,
  boundViolations,
  projectBounds,
  projectDykstra,
  projectSimplex,
  type Bounds,
  type ProjectionResult,
} from "./portfolio-projection";

const ERC_MAX_ITERS = 500; const ERC_TOL = 1e-12; const MIN_VARIANCE = 1e-18;

export interface CvarSolution { weights: Weights; feasible: boolean; violations: string[]; cvar95: number; }

export interface BootstrapBands { weights: Weights; bandLow: Weights; bandHigh: Weights; }

export interface BandOptions {
  seed?: number;
  samples?: number;
  /** Policy boxes applied to both the point estimate and every resample. */
  bounds?: Bounds;
  /** Covariance for the point estimate; defaults to the resampling covariance. */
  sigma?: Matrix;
  /** Covariance estimator applied to the full matrix and every resample (regularized). */
  covarianceOf?: (rows: number[][]) => Matrix;
}

export function vectorToWeights(vector: number[]): Weights {
  const weights = {} as Weights;
  ASSET_ORDER.forEach((id, i) => { weights[id] = vector[i] ?? 0; });
  return weights;
}

/** Exact fractions → whole percents with Σ = 100 (largest remainder). */
export function weightsToAllocation(weights: Weights): Allocation {
  const exact = ASSET_ORDER.map((id) => ({ id, value: (weights[id] ?? 0) * 100 }));
  const result = {} as Allocation;
  let assigned = 0;
  const remainders: { id: (typeof ASSET_ORDER)[number]; fraction: number }[] = [];
  for (const item of exact) {
    const floor = Math.floor(item.value);
    result[item.id] = floor;
    assigned += floor;
    remainders.push({ id: item.id, fraction: item.value - floor });
  }
  remainders.sort((a, b) => b.fraction - a.fraction);
  for (let i = 0; i < 100 - assigned; i += 1) {
    const target = remainders[i % remainders.length];
    if (target) result[target.id] = (result[target.id] ?? 0) + 1;
  }
  return result;
}

/** Allocation of a feasible optimizer candidate; null when it violates constraints. */
export function optimizerAllocation(option: OptimizerResult | undefined): Allocation | null {
  if (!option?.feasible) return null;
  return weightsToAllocation(option.weights);
}

function weightsToVector(weights: Weights): number[] {
  return ASSET_ORDER.map((id) => weights[id] ?? 0);
}

function normalize(vector: number[]): number[] {
  const sum = vector.reduce((acc, value) => acc + Math.max(0, value), 0);
  if (sum <= 0) return vector.map(() => 1 / Math.max(1, vector.length));
  return vector.map((value) => Math.max(0, value) / sum);
}

function sumOf(vector: number[]): number {
  return vector.reduce((acc, value) => acc + value, 0);
}

function projectOntoPolicy(vector: number[], bounds: Bounds): number[] {
  return projectDykstra(vector, [
    projectSimplex,
    (v) => projectBounds(v, bounds),
  ]).vector;
}

/**
 * ERC / risk budgeting via cyclical coordinate descent (Roncalli/Spinu):
 * minimizes ½ yᵀΣy − Σ b_i ln y_i, which is strictly convex and converges globally.
 * The previous fixed point y_i = b_i/(Σy)_i oscillated with period 2 on diagonal or
 * weakly correlated matrices and collapsed weights when (Σy)_i < 0.
 */
export function solveErc(sigma: Matrix, riskBudgets?: number[], bounds?: Bounds): Weights {
  const n = sigma.length;
  const budgets = riskBudgets ?? new Array<number>(n).fill(1 / n);
  const budgetSum = sumOf(budgets) || 1;
  const b = budgets.map((value) => value / budgetSum);
  const y = new Array<number>(n).fill(1);
  let previous = normalize(y);
  for (let iter = 0; iter < ERC_MAX_ITERS; iter += 1) {
    for (let i = 0; i < n; i += 1) {
      const budget = b[i] ?? 0;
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
      // (√(a²+4σb) − a) / 2σ; the first form avoids cancellation when a > 0.
      const next = a >= 0
        ? (2 * budget) / (a + root)
        : (root - a) / (2 * diagonal);
      y[i] = Math.max(MIN_VARIANCE, next);
    }
    const normalized = normalize(y);
    const delta = Math.max(...normalized.map((value, i) => Math.abs(value - (previous[i] ?? 0))));
    previous = normalized;
    if (delta < ERC_TOL) break;
  }
  const vector = normalize(y);
  return vectorToWeights(bounds ? projectOntoPolicy(vector, bounds) : vector);
}

function clusterVariance(indices: number[], sigma: Matrix): number {
  const inverse = indices.map((i) => 1 / Math.max(MIN_VARIANCE, sigma[i]?.[i] ?? 0));
  const total = inverse.reduce((acc, value) => acc + value, 0) || 1;
  let variance = 0;
  indices.forEach((i, a) => {
    indices.forEach((j, b) => {
      variance += ((inverse[a] ?? 0) / total) * ((inverse[b] ?? 0) / total)
        * (sigma[i]?.[j] ?? 0);
    });
  });
  return variance;
}

function recursiveBisection(
  order: number[],
  sigma: Matrix,
  allocation: number,
  weights: number[],
): void {
  if (order.length === 1) {
    weights[order[0]!] = allocation;
    return;
  }
  const half = Math.floor(order.length / 2);
  const left = order.slice(0, half);
  const right = order.slice(half);
  const varLeft = clusterVariance(left, sigma);
  const varRight = clusterVariance(right, sigma);
  const grand = varLeft + varRight;
  const leftShare = grand > 0 ? varRight / grand : 0.5;
  recursiveBisection(left, sigma, allocation * leftShare, weights);
  recursiveBisection(right, sigma, allocation * (1 - leftShare), weights);
}

/** Hierarchical Risk Parity with single-linkage clustering and quasi-diagonalization. */
export function solveHrp(sigma: Matrix, bounds?: Bounds): Weights {
  const n = sigma.length;
  const distance = correlationFromCovariance(sigma).map((row, i) => row.map(
    (rho, j) => Math.sqrt(Math.max(0, 0.5 * (1 - (i === j ? 1 : rho)))),
  ));
  let clusters: number[][] = Array.from({ length: n }, (_, i) => [i]);
  while (clusters.length > 1) {
    let bestDistance = Number.POSITIVE_INFINITY;
    let bestA = 0;
    let bestB = 1;
    for (let a = 0; a < clusters.length; a += 1) {
      for (let b = a + 1; b < clusters.length; b += 1) {
        let current = Number.POSITIVE_INFINITY;
        for (const i of clusters[a]!) {
          for (const j of clusters[b]!) current = Math.min(current, distance[i]?.[j] ?? 1);
        }
        if (current < bestDistance) {
          bestDistance = current;
          bestA = a;
          bestB = b;
        }
      }
    }
    const merged = [...(clusters[bestA] ?? []), ...(clusters[bestB] ?? [])];
    clusters = clusters.filter((_, index) => index !== bestA && index !== bestB);
    clusters.push(merged);
  }
  const weights = new Array<number>(n).fill(0);
  recursiveBisection(clusters[0] ?? [], sigma, 1, weights);
  const vector = normalize(weights);
  return vectorToWeights(bounds ? projectOntoPolicy(vector, bounds) : vector);
}

/** Minimum-CVaR with Dykstra projection onto simplex ∩ box ∩ duration ∩ return. */
export function solveMinCvar(
  scenarioReturns: number[][],
  muNet: number[],
  rReqNetNom: number,
  durations: number[],
  dMax: number,
  bounds: Bounds,
): CvarSolution {
  const solution = solveMinCvarVector(
    scenarioReturns, muNet, rReqNetNom, durations, dMax, bounds,
  );
  return {
    weights: vectorToWeights(solution.vector),
    feasible: solution.feasible,
    violations: solution.violations,
    cvar95: solution.cvar95,
  };
}

const defaultCovariance = (rows: number[][]): Matrix => regularize(sampleCovariance(rows, 252).covariance);

/**
 * Bootstrap [w25, w75] bands for ERC/HRP over resampled covariance matrices.
 * The point estimate uses `sigma` (or the regularized sample covariance) with the same
 * `bounds`, so the displayed point always belongs to the same estimator family as the bands.
 */
export function computeBootstrapWeightBands(
  method: "ERC" | "HRP",
  returnsMatrix: number[][],
  options: BandOptions = {},
): BootstrapBands {
  const { seed = 20261202, samples = 40, bounds } = options;
  const covarianceOf = options.covarianceOf ?? defaultCovariance;
  const n = returnsMatrix[0]?.length ?? 0;
  const full = options.sigma ?? regularize(covarianceOf(returnsMatrix));
  const point = method === "ERC" ? solveErc(full, undefined, bounds) : solveHrp(full, bounds);
  const random = mulberry32(seed);
  const rows = returnsMatrix.length;
  const draws: number[][] = [];
  for (let s = 0; s < samples; s += 1) {
    const resample: number[][] = [];
    for (let t = 0; t < rows; t += 1) {
      resample.push(returnsMatrix[Math.floor(random() * rows)] ?? []);
    }
    const covariance = regularize(covarianceOf(resample));
    const weights = method === "ERC" ? solveErc(covariance, undefined, bounds) : solveHrp(covariance, bounds);
    draws.push(weightsToVector(weights));
  }
  const bandLow = vectorToWeights(new Array<number>(n).fill(0));
  const bandHigh = vectorToWeights(new Array<number>(n).fill(0));
  for (let i = 0; i < n; i += 1) {
    const id = ASSET_ORDER[i]!;
    const column = draws.map((row) => row[i] ?? 0).sort((a, b) => a - b);
    const pointValue = point[id] ?? 0;
    // Block resampling attenuates crisis clustering, so the full-sample point can sit just
    // outside the IQR; widen the band to cover it instead of showing a point off its own range.
    bandLow[id] = Math.min(quantile(column, 0.25), pointValue);
    bandHigh[id] = Math.max(quantile(column, 0.75), pointValue);
  }
  return { weights: point, bandLow, bandHigh };
}
