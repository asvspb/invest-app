/** Small dense two-phase simplex LP solver (Batch 2 §2A.2), Bland anti-cycling. */
export const LP_TOL = 1e-10;
export const MAX_PIVOTS = 2000;
const FEAS_TOL = 1e-7;
const PIVOT_EPS = 1e-12;
const PHASE1_COST = 1;
export interface LpProblem {
  c: number[]; A_ub?: number[][]; b_ub?: number[]; A_eq?: number[][]; b_eq?: number[];
  low: number[]; high: number[];
}
export interface LpResult { status: "optimal" | "infeasible" | "unbounded" | "limit"; x: number[]; objective: number; }
interface Tableau { rows: number[][]; rhs: number[]; basis: number[]; cols: number; }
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

interface StdForm { rows: number[][]; rhs: number[]; nv: number; totalCols: number; m: number; }

/** Shifts by lower bounds, adds slacks for ≤-rows and boxes, keeps b ≥ 0. */
function buildPhase1Tableau(problem: LpProblem): StdForm | null {
  const n = problem.c.length;
  const eqRows = problem.A_eq ?? [];
  const ubRows = problem.A_ub ?? [];
  const nv = n + ubRows.length + n;
  const m = eqRows.length + ubRows.length + n;
  if (m === 0) return null;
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
    const b = (problem.b_eq?.[i] ?? 0)
      - raw.reduce((sum, value, j) => sum + value * (problem.low[j] ?? 0), 0);
    pushRow(raw, b, -1);
  }
  for (let i = 0; i < ubRows.length; i += 1) {
    const raw = ubRows[i]!;
    const b = (problem.b_ub?.[i] ?? 0)
      - raw.reduce((sum, value, j) => sum + value * (problem.low[j] ?? 0), 0);
    pushRow(raw, b, n + i);
  }
  for (let i = 0; i < n; i += 1) {
    const raw = new Array<number>(n).fill(0);
    raw[i] = 1;
    pushRow(raw, Math.max(0, (problem.high[i] ?? 0) - (problem.low[i] ?? 0)), n + ubRows.length + i);
  }
  // Artificial identity columns give a trivial Phase I feasible basis (b ≥ 0).
  for (let i = 0; i < m; i += 1) rows[i]![nv + i] = 1;
  return { rows, rhs, nv, totalCols, m };
}

/** Drives artificials out of the basis; null when the problem is infeasible. */
function removeArtificials(
  rows: number[][], rhs: number[], basis: number[], nv: number,
): { rows: number[][]; rhs: number[]; basis: number[] } | null {
  const reduced = { rows: rows.map((row) => row.slice(0, nv)), rhs: rhs.slice(), basis: basis.slice() };
  for (let i = reduced.rows.length - 1; i >= 0; i -= 1) {
    if ((reduced.basis[i] ?? 0) < nv) continue;
    if ((reduced.rhs[i] ?? 0) > FEAS_TOL) return null;
    reduced.rhs[i] = 0;
    let pivotCol = -1;
    for (let j = 0; j < nv; j += 1) {
      if (reduced.basis.includes(j)) continue;
      if (Math.abs(reduced.rows[i]?.[j] ?? 0) > PIVOT_EPS) { pivotCol = j; break; }
    }
    if (pivotCol < 0) {
      reduced.rows.splice(i, 1);
      reduced.rhs.splice(i, 1);
      reduced.basis.splice(i, 1);
      continue;
    }
    const p = reduced.rows[i]![pivotCol]!;
    for (let j = 0; j < nv; j += 1) reduced.rows[i]![j] = (reduced.rows[i]![j] ?? 0) / p;
    reduced.rhs[i] = (reduced.rhs[i] ?? 0) / p;
    for (let r = 0; r < reduced.rows.length; r += 1) {
      if (r === i) continue;
      const factor = reduced.rows[r]?.[pivotCol] ?? 0;
      if (Math.abs(factor) <= PIVOT_EPS) continue;
      for (let j = 0; j < nv; j += 1) {
        reduced.rows[r]![j] = (reduced.rows[r]![j] ?? 0) - factor * (reduced.rows[i]![j] ?? 0);
      }
      reduced.rhs[r] = (reduced.rhs[r] ?? 0) - factor * (reduced.rhs[i] ?? 0);
    }
    reduced.basis[i] = pivotCol;
  }
  return reduced;
}

const fail = (n: number, status: "infeasible" | "limit" | "unbounded"): LpResult => (
  { status, x: new Array<number>(n).fill(0), objective: 0 }
);

/** Solves the LP with a two-phase simplex; all bounds must be finite. */
export function solveLp(problem: LpProblem): LpResult {
  const n = problem.c.length;
  if (problem.low.length !== n || problem.high.length !== n) {
    throw new Error("solveLp: bounds length mismatch");
  }
  for (let i = 0; i < n; i += 1) {
    if ((problem.high[i] ?? 0) < (problem.low[i] ?? 0) - LP_TOL) return fail(n, "infeasible");
  }
  const std = buildPhase1Tableau(problem);
  if (!std) {
    const x = problem.low.slice();
    return { status: "optimal", x, objective: dotRow(problem.c, x) };
  }
  const tableau: Tableau = {
    rows: std.rows, rhs: std.rhs, basis: [], cols: std.totalCols,
  };
  for (let i = 0; i < std.m; i += 1) tableau.basis.push(std.nv + i);
  const phase1Costs = new Array<number>(std.totalCols).fill(0);
  for (let i = 0; i < std.m; i += 1) phase1Costs[std.nv + i] = PHASE1_COST;
  const budget = { left: MAX_PIVOTS };
  if (simplex(tableau, phase1Costs, std.totalCols, budget) === "limit") return fail(n, "limit");
  if (objectiveOf(phase1Costs, tableau.basis, tableau.rhs) > FEAS_TOL) return fail(n, "infeasible");
  const reduced = removeArtificials(std.rows, std.rhs, tableau.basis, std.nv);
  if (!reduced) return fail(n, "infeasible");
  const phase2Tableau: Tableau = { ...reduced, cols: std.nv };
  const phase2Costs = new Array<number>(std.nv).fill(0);
  for (let j = 0; j < n; j += 1) phase2Costs[j] = problem.c[j] ?? 0;
  const phase2 = simplex(phase2Tableau, phase2Costs, std.nv, budget);
  if (phase2 !== "optimal") return fail(n, phase2);
  const y = new Array<number>(std.nv).fill(0);
  for (let i = 0; i < phase2Tableau.rows.length; i += 1) {
    const basic = phase2Tableau.basis[i] ?? -1;
    if (basic >= 0 && basic < std.nv) y[basic] = Math.max(0, phase2Tableau.rhs[i] ?? 0);
  }
  const x = problem.low.map((value, j) => value + (y[j] ?? 0));
  return { status: "optimal", x, objective: dotRow(problem.c, x) };
}
