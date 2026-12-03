/**
 * @fileoverview Convex-set projections and Dykstra's alternating projections for the
 * portfolio optimizers (methodology §7). Pure functions, deterministic.
 */

import { ASSET_ORDER } from "./advisor-portfolio";

export interface Bounds { low: number[]; high: number[]; }

export const MAX_DYKSTRA_ITERS = 200;
export const DYKSTRA_TOL = 1e-7;
export const WEIGHT_SUM_TOL = 1e-4;
export const BOUND_TOL = 1e-6;

/** Σw = 1 and l ≤ w ≤ u; shared by the candidate cards and the CVaR fallback. */
export function boundViolations(vector: number[], bounds: Bounds): string[] {
  const violations: string[] = [];
  const sum = vector.reduce((acc, value) => acc + value, 0);
  if (Math.abs(sum - 1) > WEIGHT_SUM_TOL) violations.push("Σw ≠ 1");
  vector.forEach((value, i) => {
    if (value < (bounds.low[i] ?? 0) - BOUND_TOL || value > (bounds.high[i] ?? 1) + BOUND_TOL) {
      violations.push(`w_${ASSET_ORDER[i]} вне [l, u]`);
    }
  });
  return violations;
}

export type Projector = (vector: number[]) => number[];

export interface ProjectionResult { vector: number[]; converged: boolean; }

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

export function projectBounds(vector: number[], bounds: Bounds): number[] {
  return vector.map((value, i) => Math.min(
    bounds.high[i] ?? 1,
    Math.max(bounds.low[i] ?? 0, value),
  ));
}

export function projectHalfSpace(
  vector: number[],
  coefficients: number[],
  bound: number,
  greaterEqual: boolean,
): number[] {
  const current = coefficients.reduce((acc, value, i) => acc + value * (vector[i] ?? 0), 0);
  const ok = greaterEqual ? current >= bound - 1e-12 : current <= bound + 1e-12;
  if (ok) return [...vector];
  const norm = coefficients.reduce((acc, value) => acc + value * value, 0) || 1;
  const shift = (current - bound) / norm;
  return vector.map((value, i) => value - shift * (coefficients[i] ?? 0));
}

function residual(vector: number[], projectors: Projector[]): number {
  return projectors.reduce((worst, project) => {
    const projected = project(vector);
    return Math.max(worst, ...vector.map((value, i) => Math.abs(value - (projected[i] ?? 0))));
  }, 0);
}

/**
 * Dykstra's alternating projections onto the intersection of convex sets.
 * `converged === false` means the alternating sweep hit the iteration cap and the
 * returned point still violates at least one set — callers must not treat it as feasible.
 */
export function projectDykstra(start: number[], projectors: Projector[]): ProjectionResult {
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
  const converged = residual(x, projectors) < DYKSTRA_TOL;
  return { vector: x, converged };
}
