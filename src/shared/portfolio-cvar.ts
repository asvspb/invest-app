/**
 * @fileoverview Minimum-CVaR via exact fractional CVaR subgradients and a Rockafellar–
 * Uryasev cutting-plane LP (Batch 2 §2A.2). Pure, deterministic, no dependencies.
 */

import {
  BOUND_TOL,
  boundViolations,
  projectCappedSimplex,
  projectSimplex,
  type Bounds,
} from "./portfolio-projection";
import {
  buildBaseConstraints,
  diagnoseInfeasible,
  empiricalTailMean,
  type CvarProblemOptions,
} from "./portfolio-cvar-constraints";

export type { CvarProblemOptions } from "./portfolio-cvar-constraints";
import { LP_TOL, solveLp } from "./portfolio-lp";

const CVAR_ALPHA = 0.95;
const MAX_CUTS = 80;
const CONVERGENCE_GAP = 1e-4;
const STALE_LIMIT = 8;
const T_BOUND = 1e3;
const ASSET_COUNT = 7;
const STABILIZE = 0.5;
const NUMERIC_EPS = 1e-12;


export interface CvarSolutionVector {
  vector: number[];
  feasible: boolean;
  solverFeasible: boolean;
  violations: string[];
  cvar95: number;
  lpGap: number;
  targetReturnUsed: number;
}

interface Cut {
  grad: number[];
  rhs: number;
}

/** Exact fractional Rockafellar–Uryasev CVaR at alpha and one subgradient. */
export function exactCvarAndSubgradient(
  weights: number[],
  scenarios: number[][],
  alpha = CVAR_ALPHA,
): { cvar: number; grad: number[] } {
  const n = weights.length;
  const grad = new Array<number>(n).fill(0);
  const count = scenarios.length;
  const tailMass = (1 - alpha) * count;
  if (count === 0 || !(tailMass > NUMERIC_EPS)) return { cvar: 0, grad };
  const entries = scenarios.map((row, index) => ({
    index,
    loss: -row.reduce((sum, value, i) => sum + value * (weights[i] ?? 0), 0),
  }));
  entries.sort((a, b) => b.loss - a.loss || a.index - b.index);
  const full = Math.floor(tailMass);
  const fraction = tailMass - full;
  let sumLoss = 0;
  const addRow = (rowIndex: number, coefficient: number): void => {
    const entry = entries[rowIndex];
    if (!entry) return;
    const row = scenarios[entry.index] ?? [];
    sumLoss += coefficient * entry.loss;
    for (let i = 0; i < n; i += 1) grad[i] = (grad[i] ?? 0) - coefficient * (row[i] ?? 0);
  };
  for (let j = 0; j < full; j += 1) addRow(j, 1);
  if (fraction > 0) addRow(full, fraction);
  return {
    cvar: sumLoss / tailMass,
    grad: grad.map((value) => value / tailMass),
  };
}

/** Convenience scalar wrapper used by the Euler risk budget. */
export function exactCvar(weights: number[], scenarios: number[][], alpha = CVAR_ALPHA): number {
  return exactCvarAndSubgradient(weights, scenarios, alpha).cvar;
}

function dot(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}

export function solveMinCvarVector(
  scenarioReturns: number[][],
  muNet: number[],
  rReqNetNom: number,
  durations: number[],
  dMax: number,
  bounds: Bounds,
  options: CvarProblemOptions = {},
): CvarSolutionVector {
  const alpha = options.alpha ?? CVAR_ALPHA;
  const feeDrag = options.feeDrag ?? 0;
  const muEff = muNet.map((value) => value - feeDrag);
  const equal = new Array<number>(ASSET_COUNT).fill(1 / ASSET_COUNT);
  const base = buildBaseConstraints(muEff, rReqNetNom, durations, dMax, options);
  const fallback = (): CvarSolutionVector => {
    const lowSum = bounds.low.reduce((sum, value) => sum + value, 0);
    const highSum = bounds.high.reduce((sum, value) => sum + value, 0);
    const vector = lowSum > 1 + 1e-9 || highSum < 1 - 1e-9
      ? projectSimplex(equal)
      : projectCappedSimplex(equal, bounds);
    const violations = diagnoseInfeasible(bounds, muEff, rReqNetNom, durations, dMax, options);
    return {
      vector,
      feasible: false,
      solverFeasible: false,
      violations,
      cvar95: empiricalTailMean(vector, scenarioReturns, alpha),
      lpGap: Number.NaN,
      targetReturnUsed: rReqNetNom,
    };
  };
  const sumRow = new Array<number>(ASSET_COUNT).fill(1);
  const feasibleLp = solveLp({
    c: new Array<number>(ASSET_COUNT).fill(0),
    A_eq: [sumRow],
    b_eq: [1],
    A_ub: base.ubRows,
    b_ub: base.ubRhs,
    low: bounds.low,
    high: bounds.high,
  });
  if (feasibleLp.status !== "optimal") {
    const violations = boundViolations(feasibleLp.x, bounds);
    return violations.length > 0 ? fallback() : {
      ...fallback(),
      violations: diagnoseInfeasible(bounds, muEff, rReqNetNom, durations, dMax, options),
    };
  }

  let bestW = feasibleLp.x;
  let bestCvar = exactCvarAndSubgradient(bestW, scenarioReturns, alpha);
  const initial = exactCvarAndSubgradient(bestW, scenarioReturns, alpha);
  const cuts: Cut[] = [{
    grad: initial.grad,
    rhs: dot(initial.grad, bestW) - initial.cvar,
  }];
  let upper = bestCvar.cvar;
  let lower = Number.NEGATIVE_INFINITY;
  let stale = 0;
  let gap = Number.NaN;

  const evaluate = (w: number[]): { cvar: number; grad: number[] } =>
    exactCvarAndSubgradient(w, scenarioReturns, alpha);
  const pushCut = (w: number[], value: { cvar: number; grad: number[] }): void => {
    cuts.push({ grad: value.grad, rhs: dot(value.grad, w) - value.cvar });
  };

  for (let iter = 0; iter < MAX_CUTS; iter += 1) {
    const eqRow = [...sumRow, 0];
    const ubA = [
      ...base.ubRows.map((row) => [...row, 0]),
      ...cuts.map((cut) => [...cut.grad, -1]),
    ];
    const ubB = [...base.ubRhs, ...cuts.map((cut) => cut.rhs)];
    const master = solveLp({
      c: [...new Array<number>(ASSET_COUNT).fill(0), 1],
      A_eq: [eqRow],
      b_eq: [1],
      A_ub: ubA,
      b_ub: ubB,
      low: [...bounds.low, -T_BOUND],
      high: [...bounds.high, T_BOUND],
    });
    if (master.status !== "optimal") break;
    const wNext = master.x.slice(0, ASSET_COUNT);
    const value = evaluate(wNext);
    lower = master.x[ASSET_COUNT] ?? master.objective;
    if (value.cvar < upper - NUMERIC_EPS) {
      upper = value.cvar;
      bestW = wNext;
      bestCvar = value;
      stale = 0;
    } else {
      stale += 1;
    }
    gap = Math.max(0, (upper - lower) / Math.max(1e-9, Math.abs(upper)));
    if (gap <= CONVERGENCE_GAP) break;
    pushCut(wNext, value);
    if (stale >= STALE_LIMIT && gap > CONVERGENCE_GAP) {
      const mid = bestW.map((value0, i) => STABILIZE * value0 + (1 - STABILIZE) * (wNext[i] ?? 0));
      const midValue = evaluate(mid);
      if (midValue.cvar < upper - NUMERIC_EPS) {
        upper = midValue.cvar;
        bestW = mid;
        bestCvar = midValue;
      }
      pushCut(mid, midValue);
      stale = 0;
    }
  }

  const violations = boundViolations(bestW, bounds);
  if (dot(bestW, durations) > dMax + BOUND_TOL) violations.push("Duration(w) > D_max");
  if (dot(bestW, muEff) < rReqNetNom - BOUND_TOL) violations.push("μ_net^T w < r_req");
  const feasible = violations.length === 0;
  return {
    vector: bestW,
    feasible,
    solverFeasible: true,
    violations,
    cvar95: empiricalTailMean(bestW, scenarioReturns, alpha),
    lpGap: Number.isFinite(gap) ? gap : Number.NaN,
    targetReturnUsed: rReqNetNom,
  };
}

/** Re-export for diagnostic parity with LP tolerance checks. */
export { LP_TOL };
