/**
 * @fileoverview Convex-set projections and Dykstra's alternating projections for the
 * portfolio optimizers (methodology §7). Pure functions, deterministic.
 */

import { ASSET_ORDER } from "./advisor-portfolio";

export interface Bounds { low: number[]; high: number[]; }

export const MAX_DYKSTRA_ITERS = 600;
export const DYKSTRA_TOL = 1e-7;
export const WEIGHT_SUM_TOL = 1e-4;
export const BOUND_TOL = 1e-6;

/** Bisection depth for the capped-simplex projection; 60 halvings are far below 1e-12. */
const CAPPED_SIMPLEX_ITERS = 60;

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

/**
 * Exact Euclidean projection onto {w : Σw = 1, l ≤ w ≤ u}. The solution is
 * w_i(λ) = clamp(v_i − λ, l_i, u_i) for the unique λ where Σw_i(λ) = 1; Σw_i(λ) is
 * non-increasing in λ, so a 60-step bisection lands well inside 1e-12. This replaces the
 * two-set Dykstra pair (simplex, box), which stalled on corner optima and left the
 * candidate a hair outside a box (false feasible = false at w = 0.30 exactly).
 */
export function projectCappedSimplex(vector: number[], bounds: Bounds): number[] {
  const n = vector.length;
  const clampAt = (lambda: number): number[] => vector.map((value, i) => Math.min(
    bounds.high[i] ?? 1,
    Math.max(bounds.low[i] ?? 0, value - lambda),
  ));
  const sumAt = (lambda: number): number => clampAt(lambda).reduce((acc, value) => acc + value, 0);

  let left = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < n; i += 1) {
    left = Math.min(left, (vector[i] ?? 0) - (bounds.high[i] ?? 1));
    right = Math.max(right, (vector[i] ?? 0) - (bounds.low[i] ?? 0));
  }
  // No λ can reach Σw = 1 when the box itself cannot hold the unit mass: caller decides.
  if (!Number.isFinite(left) || !Number.isFinite(right)
    || sumAt(left) < 1 || sumAt(right) > 1) {
    return projectBounds(vector, bounds);
  }
  for (let iter = 0; iter < CAPPED_SIMPLEX_ITERS; iter += 1) {
    const mid = (left + right) / 2;
    if (sumAt(mid) > 1) left = mid;
    else right = mid;
  }
  return clampAt((left + right) / 2);
}

/**
 * Best value of c·w over the box alone (Σw = 1 ignored). For maximisation this upper-bounds
 * the true simplex optimum and for minimisation it lower-bounds it — so a failing test here
 * proves infeasibility without running the alternating projections.
 */
export function extremeOverBox(
  coefficients: number[],
  bounds: Bounds,
  maximise: boolean,
): number {
  let total = 0;
  for (let i = 0; i < coefficients.length; i += 1) {
    const value = coefficients[i] ?? 0;
    const useHigh = maximise ? value >= 0 : value < 0;
    total += value * (useHigh ? (bounds.high[i] ?? 1) : (bounds.low[i] ?? 0));
  }
  return total;
}

/** Точный максимум Σ c_i * w_i при Σ w_i = 1 и low_i ≤ w_i ≤ high_i (жадное заполнение). */
export function maxOverCappedSimplex(
  coefficients: readonly number[],
  bounds: { low: readonly number[]; high: readonly number[] },
): number {
  const n = coefficients.length;
  let lowSum = 0;
  let highSum = 0;
  const w = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    const low = bounds.low[i] ?? 0;
    const high = bounds.high[i] ?? 1;
    w[i] = low;
    lowSum += low;
    highSum += high;
  }
  let rem = 1 - lowSum;
  if (rem < -1e-9 || highSum < 1 - 1e-9) return 0;

  const order = Array.from({ length: n }, (_, i) => i)
    .sort((a, b) => (coefficients[b] ?? 0) - (coefficients[a] ?? 0));
  for (const i of order) {
    if (rem <= 0) break;
    const cap = Math.max(0, (bounds.high[i] ?? 1) - (bounds.low[i] ?? 0));
    const add = Math.min(rem, cap);
    w[i] = (w[i] ?? 0) + add;
    rem -= add;
  }
  return coefficients.reduce((acc, c, i) => acc + c * (w[i] ?? 0), 0);
}

/**
 * Доля классов, прижатых к границе l_i или u_i (допуск BOUND_TOL). Методика §7.4:
 * > 50 % классов на границах — «угловое решение», точка весов несёт мало информации.
 */
export function pinnedShare(vector: number[], bounds: Bounds): number {
  if (vector.length === 0) return 0;
  let pinned = 0;
  vector.forEach((value, i) => {
    const low = bounds.low[i] ?? 0;
    const high = bounds.high[i] ?? 1;
    if (value <= low + BOUND_TOL || value >= high - BOUND_TOL) pinned += 1;
  });
  return pinned / vector.length;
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
