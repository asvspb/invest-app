/**
 * @fileoverview Projected minimum-CVaR solver (methodology §7): tail-gradient descent
 * with Dykstra projection onto simplex ∩ box ∩ duration ∩ required-return.
 * Pure functions, deterministic. Vector form; the optimizer wraps it into Weights.
 */

import { dot, quantile } from "./portfolio-matrix";
import {
  BOUND_TOL,
  boundViolations,
  projectBounds,
  projectDykstra,
  projectHalfSpace,
  projectSimplex,
  type Bounds,
} from "./portfolio-projection";

const CVAR_ALPHA = 0.95;
const CVAR_MAX_ITERS = 300;

export interface CvarSolutionVector {
  vector: number[];
  feasible: boolean;
  violations: string[];
  cvar95: number;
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

export function solveMinCvarVector(
  scenarioReturns: number[][],
  muNet: number[],
  rReqNetNom: number,
  durations: number[],
  dMax: number,
  bounds: Bounds,
): CvarSolutionVector {
  const n = muNet.length;
  const projectors = [
    projectSimplex,
    (v: number[]) => projectBounds(v, bounds),
    (v: number[]) => projectHalfSpace(v, durations, dMax, false),
    (v: number[]) => projectHalfSpace(v, muNet, rReqNetNom, true),
  ];
  const equal = new Array<number>(n).fill(1 / n);
  const lowSum = bounds.low.reduce((acc, value) => acc + value, 0);
  const highSum = bounds.high.reduce((acc, value) => acc + value, 0);
  if (lowSum > 1 + 1e-9 || highSum < 1 - 1e-9) {
    const fallback = projectSimplex(equal);
    const violation = lowSum > 1 + 1e-9 ? "Σ l_i > 1" : "Σ u_i < 1";
    return { vector: fallback, feasible: false,
      violations: [`${violation}: симплекс и боксы несовместны`],
      cvar95: cvarOf(fallback, scenarioReturns, CVAR_ALPHA) };
  }
  const admissible = (vector: number[], converged: boolean): boolean => (
    converged
    && boundViolations(vector, bounds).length === 0
    && dot(vector, durations) <= dMax + BOUND_TOL
    && dot(vector, muNet) >= rReqNetNom - BOUND_TOL
  );
  const initial = projectDykstra(equal, projectors);
  let best = initial.vector;
  let bestCvar = cvarOf(best, scenarioReturns, CVAR_ALPHA);
  let bestAdmissible = admissible(best, initial.converged);
  let current = [...best];
  for (let iter = 1; iter <= CVAR_MAX_ITERS; iter += 1) {
    const gradient = tailGradient(current, scenarioReturns, CVAR_ALPHA);
    const step = 0.8 / Math.sqrt(iter);
    const projection = projectDykstra(
      current.map((value, i) => value - step * (gradient[i] ?? 0)),
      projectors,
    );
    const candidate = projection.vector;
    const value = cvarOf(candidate, scenarioReturns, CVAR_ALPHA);
    const currentAdmissible = admissible(candidate, projection.converged);
    // An admissible candidate always beats an inadmissible one; among equals, lower CVaR wins.
    if ((currentAdmissible && !bestAdmissible)
      || (currentAdmissible === bestAdmissible && value < bestCvar)) {
      best = candidate;
      bestCvar = value;
      bestAdmissible = currentAdmissible;
    }
    current = candidate;
  }
  const violations = boundViolations(best, bounds);
  if (dot(best, durations) > dMax + BOUND_TOL) violations.push("Duration(w) > D_max");
  if (dot(best, muNet) < rReqNetNom - BOUND_TOL) violations.push("μ_net^T w < r_req");
  return { vector: best, feasible: violations.length === 0, violations, cvar95: bestCvar };
}
