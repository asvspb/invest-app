/**
 * @fileoverview Small dense two-phase simplex LP solver (Batch 2 §2A.2).
 * Solves min cᵀx s.t. A_ub x ≤ b_ub, A_eq x = b_eq, l ≤ x ≤ u.
 * Bland's rule prevents cycling; pure TypeScript, deterministic, no dependencies.
 */

export const LP_TOL = 1e-10;
export const MAX_PIVOTS = 2000;
const FEAS_TOL = 1e-7;
const PIVOT_EPS = 1e-12;
const PHASE1_COST = 1;

export interface LpProblem {
  c: number[];
  A_ub?: number[][];
  b_ub?: number[];
  A_eq?: number[][];
  b_eq?: number[];
  low: number[];
  high: number[];
}

export interface LpResult {
  status: "optimal" | "infeasible" | "unbounded" | "limit";
  x: number[];
  objective: number;
}

interface Tableau {
  rows: number[][];
  rhs: number[];
  basis: number[];
  cols: number;
}

function dotRow(row: number[], x: number[]): number {
  let sum = 0;
  for (let j = 0; j < x.length; j += 1) sum += (row[j] ?? 0) * (x[j] ?? 0);
  return sum;
}

/** Reduced costs c_j − c_Bᵀ A_j; returns index of Bland-entering column or -1. */
function enteringColumn(tableau: Tableau, costs: number[], activeCols: number): number {
  const cb = tableau.basis.map((basic) => costs[basic] ?? 0);
  for (let j = 0; j < activeCols; j += 1) {
    let z = 0;
    for (let i = 0; i < tableau.rows.length; i += 1) {
      z += (cb[i] ?? 0) * (tableau.rows[i]?.[j] ?? 0);
    }
    if ((costs[j] ?? 0) - z < -LP_TOL) return j;
  }
  return -1;
}

function leavingRow(tableau: Tableau, col: number): number {
  let best = -1;
  let bestRatio = Number.POSITIVE_INFINITY;
  let bestBasic = Number.POSITIVE_INFINITY;
  for (let i = 0; i < tableau.rows.length; i += 1) {
    const a = tableau.rows[i]?.[col] ?? 0;
    if (a <= PIVOT_EPS) continue;
    const ratio = (tableau.rhs[i] ?? 0) / a;
    const basic = tableau.basis[i] ?? 0;
    if (ratio < bestRatio - LP_TOL
      || (Math.abs(ratio - bestRatio) <= LP_TOL && basic < bestBasic)) {
      best = i;
      bestRatio = ratio;
      bestBasic = basic;
    }
  }
  return best;
}

function pivot(tableau: Tableau, row: number, col: number): void {
  const pivotRow = tableau.rows[row]!;
  const p = pivotRow[col] ?? 0;
  for (let j = 0; j < pivotRow.length; j += 1) pivotRow[j] = (pivotRow[j] ?? 0) / p;
  tableau.rhs[row] = (tableau.rhs[row] ?? 0) / p;
  for (let i = 0; i < tableau.rows.length; i += 1) {
    if (i === row) continue;
    const current = tableau.rows[i]!;
    const factor = current[col] ?? 0;
    if (Math.abs(factor) <= PIVOT_EPS) continue;
    for (let j = 0; j < current.length; j += 1) {
      current[j] = (current[j] ?? 0) - factor * (pivotRow[j] ?? 0);
    }
    tableau.rhs[i] = (tableau.rhs[i] ?? 0) - factor * (tableau.rhs[row] ?? 0);
  }
  tableau.basis[row] = col;
}

/** Runs simplex on a canonical tableau; returns "optimal" | "unbounded" | "limit". */
function simplex(
  tableau: Tableau,
  costs: number[],
  activeCols: number,
  budget: { left: number },
): "optimal" | "unbounded" | "limit" {
  while (budget.left > 0) {
    const entering = enteringColumn(tableau, costs, activeCols);
    if (entering < 0) return "optimal";
    const leaving = leavingRow(tableau, entering);
    if (leaving < 0) return "unbounded";
    pivot(tableau, leaving, entering);
    budget.left -= 1;
  }
  return "limit";
}

function objectiveOf(costs: number[], basis: number[], rhs: number[]): number {
  return basis.reduce((sum, basic, i) => sum + (costs[basic] ?? 0) * (rhs[i] ?? 0), 0);
}

/** Solves the LP with a two-phase simplex; all bounds must be finite. */
export function solveLp(problem: LpProblem): LpResult {
  const n = problem.c.length;
  const low = problem.low;
  const high = problem.high;
  if (low.length !== n || high.length !== n) {
    throw new Error("solveLp: bounds length mismatch");
  }
  for (let i = 0; i < n; i += 1) {
    if ((high[i] ?? 0) < (low[i] ?? 0) - LP_TOL) {
      return { status: "infeasible", x: new Array<number>(n).fill(0), objective: 0 };
    }
  }
  const eqRows = problem.A_eq ?? [];
  const eqB = problem.b_eq ?? [];
  const ubRows = problem.A_ub ?? [];
  const ubB = problem.b_ub ?? [];
  const slackCount = ubRows.length + n;
  const nv = n + slackCount;
  const m = eqRows.length + ubRows.length + n;
  if (m === 0) {
    const x = low.slice();
    return { status: "optimal", x, objective: dotRow(problem.c, x) };
  }
  const totalCols = nv + m;
  const rows: number[][] = [];
  const rhs: number[] = [];

  const pushRow = (coeffs: number[], value: number, slackCol: number): void => {
    const row = new Array<number>(totalCols).fill(0);
    coeffs.forEach((value0, j) => { row[j] = value0; });
    if (slackCol >= 0) row[slackCol] = 1;
    if (value < 0) {
      for (let j = 0; j < totalCols; j += 1) row[j] = -(row[j] ?? 0);
      rhs.push(-value);
    } else {
      rhs.push(value);
    }
    rows.push(row);
  };

  for (let i = 0; i < eqRows.length; i += 1) {
    const raw = eqRows[i]!;
    const shifted = raw.map((value, j) => value * -(low[j] ?? 0));
    const b = (eqB[i] ?? 0) + shifted.reduce((s, v) => s + v, 0);
    pushRow(raw, b, -1);
  }
  for (let i = 0; i < ubRows.length; i += 1) {
    const raw = ubRows[i]!;
    const shifted = raw.reduce((sum, value, j) => sum - value * (low[j] ?? 0), 0);
    pushRow(raw, (ubB[i] ?? 0) + shifted, n + i);
  }
  for (let i = 0; i < n; i += 1) {
    const raw = new Array<number>(n).fill(0);
    raw[i] = 1;
    pushRow(raw, Math.max(0, (high[i] ?? 0) - (low[i] ?? 0)), n + ubRows.length + i);
  }

  // Artificial identity columns give a trivial Phase I feasible basis (b ≥ 0).
  const tableau: Tableau = { rows, rhs, basis: [], cols: totalCols };
  for (let i = 0; i < m; i += 1) {
    rows[i]![nv + i] = 1;
    tableau.basis.push(nv + i);
  }

  const phase1Costs = new Array<number>(totalCols).fill(0);
  for (let i = 0; i < m; i += 1) phase1Costs[nv + i] = PHASE1_COST;
  const budget = { left: MAX_PIVOTS };
  const phase1 = simplex(tableau, phase1Costs, totalCols, budget);
  if (phase1 === "limit") {
    return { status: "limit", x: new Array<number>(n).fill(0), objective: 0 };
  }
  const phase1Objective = objectiveOf(phase1Costs, tableau.basis, tableau.rhs);
  if (phase1Objective > FEAS_TOL) {
    return { status: "infeasible", x: new Array<number>(n).fill(0), objective: 0 };
  }

  // Drop artificial columns and rows that stayed basic with an artificial.
  const reducedRows = rows.map((row) => row.slice(0, nv));
  const reducedRhs = rhs.slice();
  const reducedBasis = tableau.basis.slice();
  for (let i = reducedRows.length - 1; i >= 0; i -= 1) {
    if ((reducedBasis[i] ?? 0) < nv) continue;
    if ((reducedRhs[i] ?? 0) > FEAS_TOL) {
      return { status: "infeasible", x: new Array<number>(n).fill(0), objective: 0 };
    }
    reducedRhs[i] = 0;
    let pivotCol = -1;
    for (let j = 0; j < nv; j += 1) {
      if (reducedBasis.includes(j)) continue;
      if (Math.abs(reducedRows[i]?.[j] ?? 0) > PIVOT_EPS) {
        pivotCol = j;
        break;
      }
    }
    if (pivotCol < 0) {
      reducedRows.splice(i, 1);
      reducedRhs.splice(i, 1);
      reducedBasis.splice(i, 1);
      continue;
    }
    const p = reducedRows[i]![pivotCol]!;
    for (let j = 0; j < nv; j += 1) {
      reducedRows[i]![j] = (reducedRows[i]![j] ?? 0) / p;
    }
    reducedRhs[i] = (reducedRhs[i] ?? 0) / p;
    for (let r = 0; r < reducedRows.length; r += 1) {
      if (r === i) continue;
      const factor = reducedRows[r]?.[pivotCol] ?? 0;
      if (Math.abs(factor) <= PIVOT_EPS) continue;
      for (let j = 0; j < nv; j += 1) {
        reducedRows[r]![j] = (reducedRows[r]![j] ?? 0) - factor * (reducedRows[i]![j] ?? 0);
      }
      reducedRhs[r] = (reducedRhs[r] ?? 0) - factor * (reducedRhs[i] ?? 0);
    }
    reducedBasis[i] = pivotCol;
  }

  const phase2Tableau: Tableau = {
    rows: reducedRows,
    rhs: reducedRhs,
    basis: reducedBasis,
    cols: nv,
  };
  const phase2Costs = new Array<number>(nv).fill(0);
  for (let j = 0; j < n; j += 1) phase2Costs[j] = problem.c[j] ?? 0;
  const phase2 = simplex(phase2Tableau, phase2Costs, nv, budget);
  if (phase2 === "unbounded") {
    return { status: "unbounded", x: new Array<number>(n).fill(0), objective: 0 };
  }
  if (phase2 === "limit") {
    return { status: "limit", x: new Array<number>(n).fill(0), objective: 0 };
  }
  const y = new Array<number>(nv).fill(0);
  for (let i = 0; i < phase2Tableau.rows.length; i += 1) {
    const basic = phase2Tableau.basis[i] ?? -1;
    if (basic >= 0 && basic < nv) y[basic] = Math.max(0, phase2Tableau.rhs[i] ?? 0);
  }
  const x = low.map((value, j) => value + (y[j] ?? 0));
  return { status: "optimal", x, objective: dotRow(problem.c, x) };
}
