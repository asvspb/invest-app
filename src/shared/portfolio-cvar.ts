/**
 * @fileoverview Projected minimum-CVaR solver (methodology §7): tail-gradient descent
 * with Dykstra projection onto simplex ∩ box ∩ duration ∩ required-return.
 * Pure functions, deterministic. Vector form; the optimizer wraps it into Weights.
 */

import { dot, quantile } from "./portfolio-matrix";
import {
  BOUND_TOL,
  boundViolations,
  extremeOverBox,
  projectCappedSimplex,
  projectDykstra,
  projectHalfSpace,
  projectSimplex,
  type Bounds,
} from "./portfolio-projection";

const CVAR_ALPHA = 0.95;
const CVAR_MAX_ITERS = 300;
/** Stop after this many steps without a new best admissible point (tail CVaR plateaus). */
const CVAR_PATIENCE = 25;
/** Improvements below this are numerical noise, not progress — they must not reset patience. */
const CVAR_GAIN_MIN = 1e-6;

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
  // Capped simplex goes LAST so the returned point always has Σw = 1 inside the box; a
  // violated μ/duration face is then the honest feasibility signal instead of junk.
  const projectors = [
    (v: number[]) => projectHalfSpace(v, durations, dMax, false),
    (v: number[]) => projectHalfSpace(v, muNet, rReqNetNom, true),
    (v: number[]) => projectCappedSimplex(v, bounds),
  ];
  const equal = new Array<number>(n).fill(1 / n);
  const lowSum = bounds.low.reduce((acc, value) => acc + value, 0);
  const highSum = bounds.high.reduce((acc, value) => acc + value, 0);
  if (lowSum > 1 + 1e-9 || highSum < 1 - 1e-9) {
    const fallback = projectSimplex(equal);
    const violation = lowSum > 1 + 1e-9 ? "Σ l_i > 1" : "Σ u_i < 1";
    return { vector: fallback, feasible: false,
      violations: [`${violation}: симплекс и боксы несовместимы`],
      cvar95: cvarOf(fallback, scenarioReturns, CVAR_ALPHA) };
  }
  // Cheap relaxations: a box-only optimum bounds the true one, so these two tests can
  // reject an unreachable r_req / D_max up front instead of grinding Dykstra for seconds.
  const maxMu = extremeOverBox(muNet, bounds, true);
  const minDuration = extremeOverBox(durations, bounds, false);
  if (maxMu < rReqNetNom - BOUND_TOL || minDuration > dMax + BOUND_TOL) {
    const fallback = projectCappedSimplex(equal, bounds);
    const violations: string[] = [];
    if (maxMu < rReqNetNom - BOUND_TOL) {
      violations.push(`μ_net^T w < r_req: максимум в коробках ${(maxMu * 100).toFixed(2)} %`);
    }
    if (minDuration > dMax + BOUND_TOL) {
      violations.push(`Duration(w) > D_max: минимум в коробках ${minDuration.toFixed(2)} г.`);
    }
    return { vector: fallback, feasible: false, violations,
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
  let stale = 0;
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
      || (currentAdmissible === bestAdmissible && value < bestCvar - CVAR_GAIN_MIN)) {
      best = candidate;
      bestCvar = value;
      bestAdmissible = currentAdmissible;
      stale = 0;
    } else if (bestAdmissible) {
      // Patience applies only while polishing an already admissible point: the tail gradient
      // is non-smooth and may not improve every step, but the search must never stop before
      // any feasible point has been found.
      stale += 1;
      if (stale >= CVAR_PATIENCE) break;
    }
    current = candidate;
  }
  const violations = boundViolations(best, bounds);
  if (dot(best, durations) > dMax + BOUND_TOL) violations.push("Duration(w) > D_max");
  if (dot(best, muNet) < rReqNetNom - BOUND_TOL) violations.push("μ_net^T w < r_req");
  return { vector: best, feasible: violations.length === 0, violations, cvar95: bestCvar };
}
