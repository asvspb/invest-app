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
  projectCappedSimplex,
  type Bounds,
} from "./portfolio-projection";
import {
  MARKET_INDICES,
  embedMarketSigma,
  extractMarketSigma,
  projectMarketRows,
} from "./portfolio-presets";
import { solveMinCvarVector, type CvarProblemOptions } from "./portfolio-cvar";
import { mulberry32 } from "./portfolio-stress";
import {
  ALLOCATION_TOL,
  allocationConstraintViolation,
  constrainedAllocation,
  type AllocationConstraints,
} from "./portfolio-allocation";
import type { Allocation } from "./advisor-types";
import type { OptimizerResult, Weights } from "./portfolio-types";

export {
  BOUND_TOL,
  DYKSTRA_TOL,
  MAX_DYKSTRA_ITERS,
  WEIGHT_SUM_TOL,
  boundViolations,
  maxOverCappedSimplex,
  pinnedShare,
  projectBounds,
  projectDykstra,
  projectSimplex,
  type Bounds,
  type ProjectionResult,
} from "./portfolio-projection";

export { solveErc } from "./portfolio-erc";
import { solveErc } from "./portfolio-erc";

export interface CvarSolution {
  weights: Weights;
  feasible: boolean;
  solverFeasible: boolean;
  violations: string[];
  cvar95: number;
  lpGap: number;
  targetReturnUsed: number;
}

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

/**
 * Exact fractions → whole percents with Σ = 100. Without constraints this is the
 * legacy largest remainder in [0, 100]; with constraints it respects integer bounds
 * and repairs active duration / required-return constraints by ±1 p.p. swaps.
 */
export function weightsToAllocation(
  weights: Weights,
  constraints?: AllocationConstraints,
): Allocation {
  return constrainedAllocation(weights, constraints);
}

/** Allocation of a feasible optimizer candidate; null when it violates constraints. */
export function optimizerAllocation(
  option: OptimizerResult | undefined,
  constraints?: AllocationConstraints,
): Allocation | null {
  if (!option?.feasible) return null;
  const allocation = weightsToAllocation(option.weights, constraints);
  if (constraints && allocationConstraintViolation(allocation, constraints) > ALLOCATION_TOL) {
    return null;
  }
  return allocation;
}

function weightsToVector(weights: Weights): number[] {
  return ASSET_ORDER.map((id) => weights[id] ?? 0);
}

function normalize(vector: number[]): number[] {
  const sum = vector.reduce((acc, value) => acc + Math.max(0, value), 0);
  if (sum <= 0) return vector.map(() => 1 / Math.max(1, vector.length));
  return vector.map((value) => Math.max(0, value) / sum);
}

const MIN_VARIANCE = 1e-18;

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

function marketWeightsToFull(vector: number[], fixedDepositsWeight = 0): Weights {
  const weights = {} as Weights;
  for (const id of ASSET_ORDER) weights[id] = 0;
  const marketScale = 1 - fixedDepositsWeight;
  MARKET_INDICES.forEach((assetIndex, i) => {
    weights[ASSET_ORDER[assetIndex]!] = (vector[i] ?? 0) * marketScale;
  });
  weights.bank_deposits = fixedDepositsWeight;
  return weights;
}

/** Hierarchical Risk Parity over the 6 market classes (bank_deposits fixed at 0). */
export function solveHrp(sigma: Matrix, bounds?: Bounds, fixedDepositsWeight = 0): Weights {
  const sigmaMarket = extractMarketSigma(sigma);
  const n = sigmaMarket.length;
  const distance = correlationFromCovariance(sigmaMarket).map((row, i) => row.map(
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
  recursiveBisection(clusters[0] ?? [], sigmaMarket, 1, weights);
  const vector = normalize(weights);
  const marketScale = Math.max(1e-12, 1 - fixedDepositsWeight);
  const marketBounds = bounds
    ? {
      low: MARKET_INDICES.map((index) => (bounds.low[index] ?? 0) / marketScale),
      high: MARKET_INDICES.map((index) => (bounds.high[index] ?? 1) / marketScale),
    }
    : undefined;
  return marketWeightsToFull(
    marketBounds ? projectCappedSimplex(vector, marketBounds) : vector,
    fixedDepositsWeight,
  );
}

/** Minimum-CVaR via exact fractional CVaR cutting-plane LP over the policy polytope. */
export function solveMinCvar(
  scenarioReturns: number[][],
  muNet: number[],
  rReqNetNom: number,
  durations: number[],
  dMax: number,
  bounds: Bounds,
  options?: CvarProblemOptions,
): CvarSolution {
  const solution = solveMinCvarVector(
    scenarioReturns, muNet, rReqNetNom, durations, dMax, bounds, options,
  );
  return {
    weights: vectorToWeights(solution.vector),
    feasible: solution.feasible,
    solverFeasible: solution.solverFeasible,
    violations: solution.violations,
    cvar95: solution.cvar95,
    lpGap: solution.lpGap,
    targetReturnUsed: solution.targetReturnUsed,
  };
}

const defaultCovariance = (rows: number[][]): Matrix => regularize(
  embedMarketSigma(sampleCovariance(projectMarketRows(rows), 252).covariance),
);
const BLOCK_MEAN_DAYS = 21;

/** Stationary block bootstrap row resampling (synchronous across all classes). */
function blockResample(
  returnsMatrix: number[][],
  random: () => number,
): number[][] {
  const rows = returnsMatrix.length;
  const resample: number[][] = [];
  let index = Math.floor(random() * rows);
  const resetProb = 1 / BLOCK_MEAN_DAYS;
  for (let t = 0; t < rows; t += 1) {
    resample.push(returnsMatrix[index] ?? []);
    index = random() < resetProb
      ? Math.floor(random() * rows)
      : (index + 1) % rows;
  }
  return resample;
}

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
  const draws: number[][] = [];
  for (let s = 0; s < samples; s += 1) {
    const resample = blockResample(returnsMatrix, random);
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
