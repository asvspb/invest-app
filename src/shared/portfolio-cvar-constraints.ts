/**
 * @fileoverview CVaR problem options, linear polytope rows and infeasibility diagnostics
 * (Batch 2 §2A.2). Pure functions, no dependencies beyond projection helpers.
 */

import {
  BOUND_TOL,
  extremeOverBox,
  type Bounds,
} from "./portfolio-projection";

const ASSET_COUNT = 7;

export interface CvarProblemOptions {
  alpha?: number;
  feeDrag?: number;
  maxFxShare?: number;
  almFloor?: number;
  stressLossRows?: number[][];
  stressDTest?: number;
}

export interface BaseConstraints {
  ubRows: number[][];
  ubRhs: number[];
}

export function buildBaseConstraints(
  muEff: number[],
  rTarget: number,
  durations: number[],
  dMax: number,
  options: CvarProblemOptions,
): BaseConstraints {
  const rows: number[][] = [];
  const rhs: number[] = [];
  rows.push([...durations]);
  rhs.push(dMax);
  rows.push(muEff.map((value) => -value));
  rhs.push(-rTarget);
  if (options.maxFxShare !== undefined) {
    const row = new Array<number>(ASSET_COUNT).fill(0);
    row[3] = 1;
    rows.push(row);
    rhs.push(options.maxFxShare);
  }
  if (options.almFloor !== undefined) {
    const row = new Array<number>(ASSET_COUNT).fill(0);
    row[0] = -1;
    row[6] = -1;
    rows.push(row);
    rhs.push(-options.almFloor);
  }
  if (options.stressLossRows && options.stressDTest !== undefined) {
    for (const lossRow of options.stressLossRows) {
      rows.push(lossRow.slice(0, ASSET_COUNT));
      rhs.push(options.stressDTest);
    }
  }
  return { ubRows: rows, ubRhs: rhs };
}

export function diagnoseInfeasible(
  bounds: Bounds,
  muEff: number[],
  rTarget: number,
  durations: number[],
  dMax: number,
  options: CvarProblemOptions,
): string[] {
  const violations: string[] = [];
  const lowSum = bounds.low.reduce((sum, value) => sum + value, 0);
  const highSum = bounds.high.reduce((sum, value) => sum + value, 0);
  if (lowSum > 1 + 1e-9) violations.push("Σ l_i > 1: симплекс и боксы несовместимы");
  if (highSum < 1 - 1e-9) violations.push("Σ u_i < 1: симплекс и боксы несовместимы");
  const maxMu = extremeOverBox(muEff, bounds, true);
  if (maxMu < rTarget - BOUND_TOL) {
    violations.push(`μ_net^T w < r_req: максимум в коробках ${(maxMu * 100).toFixed(2)} %`);
  }
  const minDuration = extremeOverBox(durations, bounds, false);
  if (minDuration > dMax + BOUND_TOL) {
    violations.push(`Duration(w) > D_max: минимум в коробках ${minDuration.toFixed(2)} г.`);
  }
  if (options.maxFxShare !== undefined && (bounds.low[3] ?? 0) > options.maxFxShare + BOUND_TOL) {
    violations.push(`FX-доля: минимум в коробках ${((bounds.low[3] ?? 0) * 100).toFixed(2)} % > ${(options.maxFxShare * 100).toFixed(2)} %`);
  }
  if (options.almFloor !== undefined) {
    const maxLiquidity = Math.min(
      (bounds.high[0] ?? 0) + (bounds.high[6] ?? 0),
      1 - [1, 2, 3, 4, 5].reduce((sum, i) => sum + (bounds.low[i] ?? 0), 0),
    );
    if (maxLiquidity < options.almFloor - BOUND_TOL) {
      violations.push(`ALM-пол ликвидности: максимум ${(maxLiquidity * 100).toFixed(2)} % < ${(options.almFloor * 100).toFixed(2)} %`);
    }
  }
  if (options.stressLossRows && options.stressDTest !== undefined) {
    options.stressLossRows.forEach((lossRow, index) => {
      // Минимум потерь в коробках (без Σw = 1): если и он пробивает D_test, ограничение
      // недостижимо; иначе G5-строка не при чём и в диагностике не виновата.
      const best = extremeOverBox(lossRow.slice(0, ASSET_COUNT), bounds, false);
      if (best > options.stressDTest! + BOUND_TOL) {
        violations.push(`Стресс G5 #${index + 1}: минимум потерь в коробках ${(best * 100).toFixed(2)} % > D_test ${(options.stressDTest! * 100).toFixed(2)} %`);
      }
    });
  }
  if (violations.length === 0) violations.push("линейные ограничения полиэдра несовместимы");
  return violations;
}

const CVAR_ALPHA = 0.95;

/** Empirical tail mean over ceil((1−α)·S) worst scenarios (reporting parity metric). */
export function empiricalTailMean(
  weights: number[],
  scenarios: number[][],
  alpha = CVAR_ALPHA,
): number {
  if (scenarios.length === 0) return 0;
  const losses = scenarios.map((row) => (
    -row.reduce((sum, value, i) => sum + value * (weights[i] ?? 0), 0)
  ));
  losses.sort((a, b) => b - a);
  const count = Math.max(1, Math.ceil((1 - alpha) * scenarios.length));
  const tail = losses.slice(0, Math.min(count, losses.length));
  return tail.reduce((sum, value) => sum + value, 0) / tail.length;
}
