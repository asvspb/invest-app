/**
 * @fileoverview Robust portfolio optimizers (methodology §7): ERC (Spinu convex form),
 * HRP (López de Prado), projected minimum-CVaR with Dykstra constraints, and
 * bootstrap weight bands. Pure functions, deterministic, no dependencies.
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import {
  correlationFromCovariance,
  dot,
  matVec,
  quantile,
  sampleCovariance,
  type Matrix,
} from "./portfolio-matrix";
import { mulberry32 } from "./portfolio-stress";
import type { Weights } from "./portfolio-types";

export const MAX_DYKSTRA_ITERS = 200;
export const DYKSTRA_TOL = 1e-7;
const ERC_MAX_ITERS = 200; const ERC_TOL = 1e-10;
const CVAR_ALPHA = 0.95; const CVAR_MAX_ITERS = 300; const MIN_VARIANCE = 1e-18;

export interface Bounds { low: number[]; high: number[]; }

export interface CvarSolution { weights: Weights; feasible: boolean; violations: string[]; cvar95: number; }

export interface BootstrapBands { weights: Weights; bandLow: Weights; bandHigh: Weights; }

export function vectorToWeights(vector: number[]): Weights {
  const weights = {} as Weights;
  ASSET_ORDER.forEach((id, i) => { weights[id] = vector[i] ?? 0; });
  return weights;
}

function weightsToVector(weights: Weights): number[] {
  return ASSET_ORDER.map((id) => weights[id] ?? 0);
}

function normalize(vector: number[]): number[] {
  const sum = vector.reduce((acc, value) => acc + Math.max(0, value), 0);
  if (sum <= 0) return vector.map(() => 1 / Math.max(1, vector.length));
  return vector.map((value) => Math.max(0, value) / sum);
}

/** Euclidean projection onto the probability simplex (sort-based). */
export function projectSimplex(vector: number[]): number[] {
  const sorted = [...vector].sort((a, b) => b - a);
  let cumulative = 0;
  let theta = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    cumulative += sorted[i] ?? 0;
    const candidate = (cumulative - 1) / (i + 1);
    if ((sorted[i] ?? 0) - candidate > 0) theta = candidate;
  }
  return vector.map((value) => Math.max(0, value - theta));
}

function projectBox(vector: number[], bounds: Bounds): number[] {
  return vector.map((value, i) => Math.min(
    bounds.high[i] ?? 1,
    Math.max(bounds.low[i] ?? 0, value),
  ));
}

function projectHalfSpace(
  vector: number[],
  coefficients: number[],
  bound: number,
  greaterEqual: boolean,
): number[] {
  const current = dot(coefficients, vector);
  const ok = greaterEqual ? current >= bound - 1e-12 : current <= bound + 1e-12;
  if (ok) return [...vector];
  const norm = dot(coefficients, coefficients) || 1;
  const shift = (current - bound) / norm;
  return vector.map((value, i) => value - shift * (coefficients[i] ?? 0));
}

type Projector = (vector: number[]) => number[];

/** Dykstra's alternating projections onto the intersection of convex sets. */
export function projectDykstra(start: number[], projectors: Projector[]): number[] {
  const n = start.length;
  let x = [...start];
  const corrections = projectors.map(() => new Array<number>(n).fill(0));
  for (let iter = 0; iter < MAX_DYKSTRA_ITERS; iter += 1) {
    let maxDelta = 0;
    projectors.forEach((project, k) => {
      const shifted = x.map((value, i) => value + (corrections[k]?.[i] ?? 0));
      const projected = project(shifted);
      const correction = corrections[k]!;
      for (let i = 0; i < n; i += 1) {
        correction[i] = (shifted[i] ?? 0) - (projected[i] ?? 0);
        maxDelta = Math.max(maxDelta, Math.abs((projected[i] ?? 0) - (x[i] ?? 0)));
      }
      x = projected;
    });
    if (maxDelta < DYKSTRA_TOL) break;
  }
  return x;
}

/** ERC / risk budgeting via Spinu's convex fixed point. */
export function solveErc(sigma: Matrix, riskBudgets?: number[], bounds?: Bounds): Weights {
  const n = sigma.length;
  const budgets = riskBudgets ?? new Array<number>(n).fill(1 / n);
  let y = new Array<number>(n).fill(1);
  for (let iter = 0; iter < ERC_MAX_ITERS; iter += 1) {
    const sigmaY = matVec(sigma, y);
    const next = y.map((_, i) => (budgets[i] ?? 0) / Math.max(MIN_VARIANCE, sigmaY[i] ?? 0));
    const normalized = normalize(next);
    const delta = Math.max(...normalized.map((value, i) => Math.abs(value - (y[i] ?? 0))));
    y = normalized;
    if (!Number.isFinite(delta) || delta < ERC_TOL) break;
  }
  const vector = normalize(y);
  const projected = bounds ? projectDykstra(vector, [
    projectSimplex,
    (v) => projectBox(v, bounds),
  ]) : vector;
  return vectorToWeights(projected);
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
export function solveHrp(sigma: Matrix): Weights {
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
  return vectorToWeights(normalize(weights));
}

function cvarOf(weights: number[], scenarios: number[][], alpha: number): number {
  const losses = scenarios.map((row) => -dot(row, weights));
  const sorted = [...losses].sort((a, b) => a - b);
  const threshold = quantile(sorted, alpha);
  const tail = losses.filter((loss) => loss >= threshold);
  if (tail.length === 0) return 0;
  return tail.reduce((acc, loss) => acc + loss, 0) / tail.length;
}

function tailGradient(weights: number[], scenarios: number[][], alpha: number): number[] {
  const losses = scenarios.map((row) => -dot(row, weights));
  const threshold = quantile([...losses].sort((a, b) => a - b), alpha);
  const tail = scenarios.filter((_, index) => (losses[index] ?? 0) >= threshold);
  const gradient = new Array<number>(weights.length).fill(0);
  if (tail.length === 0) return gradient;
  for (const row of tail) {
    row.forEach((value, i) => { gradient[i] = (gradient[i] ?? 0) - value / tail.length; });
  }
  return gradient;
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
  const n = muNet.length;
  const projectors: Projector[] = [
    projectSimplex,
    (v) => projectBox(v, bounds),
    (v) => projectHalfSpace(v, durations, dMax, false),
    (v) => projectHalfSpace(v, muNet, rReqNetNom, true),
  ];
  const equal = new Array<number>(n).fill(1 / n);
  const lowSum = bounds.low.reduce((acc, value) => acc + value, 0);
  const highSum = bounds.high.reduce((acc, value) => acc + value, 0);
  if (lowSum > 1 + 1e-9 || highSum < 1 - 1e-9) {
    const fallback = projectSimplex(equal);
    const violation = lowSum > 1 + 1e-9 ? "Σ l_i > 1" : "Σ u_i < 1";
    return { weights: vectorToWeights(fallback), feasible: false,
      violations: [`${violation}: симплекс и боксы несовместны`],
      cvar95: cvarOf(fallback, scenarioReturns, CVAR_ALPHA) };
  }
  let best = projectDykstra(equal, projectors);
  let bestCvar = cvarOf(best, scenarioReturns, CVAR_ALPHA);
  let current = [...best];
  for (let iter = 1; iter <= CVAR_MAX_ITERS; iter += 1) {
    const gradient = tailGradient(current, scenarioReturns, CVAR_ALPHA);
    const step = 0.8 / Math.sqrt(iter);
    const candidate = projectDykstra(
      current.map((value, i) => value - step * (gradient[i] ?? 0)),
      projectors,
    );
    const value = cvarOf(candidate, scenarioReturns, CVAR_ALPHA);
    if (value < bestCvar) {
      best = candidate;
      bestCvar = value;
    }
    current = candidate;
  }
  const violations: string[] = [];
  if (Math.abs(best.reduce((acc, value) => acc + value, 0) - 1) > 1e-4) violations.push("Σw ≠ 1");
  best.forEach((value, i) => {
    if (value < (bounds.low[i] ?? 0) - 1e-6 || value > (bounds.high[i] ?? 1) + 1e-6) {
      violations.push(`w_${ASSET_ORDER[i]} вне [l, u]`);
    }
  });
  if (dot(best, durations) > dMax + 1e-6) violations.push("Duration(w) > D_max");
  if (dot(best, muNet) < rReqNetNom - 1e-6) violations.push("μ_net^T w < r_req");
  return { weights: vectorToWeights(best), feasible: violations.length === 0, violations, cvar95: bestCvar };
}

/** Bootstrap [w25, w75] bands for ERC/HRP over resampled covariance matrices. */
export function computeBootstrapWeightBands(
  method: "ERC" | "HRP",
  returnsMatrix: number[][],
  seed = 20261202,
  samples = 40,
): BootstrapBands {
  const n = returnsMatrix[0]?.length ?? 0;
  const full = sampleCovariance(returnsMatrix, 252).covariance;
  const point = method === "ERC" ? solveErc(full) : solveHrp(full);
  const random = mulberry32(seed);
  const rows = returnsMatrix.length;
  const draws: number[][] = [];
  for (let s = 0; s < samples; s += 1) {
    const resample: number[][] = [];
    for (let t = 0; t < rows; t += 1) {
      resample.push(returnsMatrix[Math.floor(random() * rows)] ?? []);
    }
    const covariance = sampleCovariance(resample, 252).covariance;
    const weights = method === "ERC" ? solveErc(covariance) : solveHrp(covariance);
    draws.push(weightsToVector(weights));
  }
  const bandLow = vectorToWeights(new Array<number>(n).fill(0));
  const bandHigh = vectorToWeights(new Array<number>(n).fill(0));
  for (let i = 0; i < n; i += 1) {
    const column = draws.map((row) => row[i] ?? 0).sort((a, b) => a - b);
    bandLow[ASSET_ORDER[i]!] = quantile(column, 0.25);
    bandHigh[ASSET_ORDER[i]!] = quantile(column, 0.75);
  }
  return { weights: point, bandLow, bandHigh };
}
