/**
 * @fileoverview Constraint-aware whole-percent allocation bridge (Batch 1 §2.5).
 * Largest remainder inside integer bounds followed by deterministic ±1 p.p. swaps
 * that restore active duration / required-return constraints.
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import type { Allocation } from "./advisor-types";
import type { Bounds } from "./portfolio-projection";
import type { Weights } from "./portfolio-types";

export interface AllocationConstraints {
  bounds?: Bounds;
  durations?: number[];
  dMax?: number;
  muNet?: number[];
  rReqNetNom?: number;
  maxFxShare?: number;
  almFloor?: number;
  stressLossRows?: number[][];
  stressDTest?: number;
}

export const ALLOCATION_TOL = 1e-9;
const MAX_SWAPS = 50;
const PERCENT = 100;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

function integerBounds(bounds?: Bounds): { low: number[]; high: number[] } {
  if (!bounds) {
    return {
      low: ASSET_ORDER.map(() => 0),
      high: ASSET_ORDER.map(() => PERCENT),
    };
  }
  return {
    low: ASSET_ORDER.map((_, i) => clamp(Math.ceil((bounds.low[i] ?? 0) * PERCENT - 1e-9), 0, PERCENT)),
    high: ASSET_ORDER.map((_, i) => clamp(Math.floor((bounds.high[i] ?? 1) * PERCENT + 1e-9), 0, PERCENT)),
  };
}

function largestRemainder(
  exact: number[],
  low: number[],
  high: number[],
): number[] {
  const result = new Array<number>(exact.length).fill(0);
  const remainders: { index: number; fraction: number }[] = [];
  let assigned = 0;
  for (let i = 0; i < exact.length; i += 1) {
    const floor = Math.floor(exact[i] ?? 0);
    result[i] = clamp(floor, low[i] ?? 0, high[i] ?? PERCENT);
    assigned += result[i]!;
    remainders.push({ index: i, fraction: (exact[i] ?? 0) - floor });
  }
  while (assigned > PERCENT) {
    let pick = -1;
    for (let i = 0; i < result.length; i += 1) {
      if (result[i]! <= (low[i] ?? 0)) continue;
      if (pick < 0 || (remainders[i]?.fraction ?? 0) < (remainders[pick]?.fraction ?? 0)) pick = i;
    }
    if (pick < 0) break;
    result[pick] = result[pick]! - 1;
    assigned -= 1;
  }
  remainders.sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  let guard = 0;
  while (assigned < PERCENT && guard < remainders.length * PERCENT * 2) {
    const candidate = remainders[guard % remainders.length];
    guard += 1;
    if (!candidate) break;
    if (result[candidate.index]! >= (high[candidate.index] ?? PERCENT)) continue;
    result[candidate.index] = result[candidate.index]! + 1;
    assigned += 1;
  }
  return result;
}

function constraintViolation(percent: number[], constraints: AllocationConstraints): number {
  const weights = percent.map((value) => value / PERCENT);
  let violation = 0;
  if (constraints.durations && constraints.dMax !== undefined) {
    const duration = weights.reduce(
      (sum, weight, i) => sum + weight * (constraints.durations?.[i] ?? 0),
      0,
    );
    if (duration > constraints.dMax + ALLOCATION_TOL) {
      violation += duration - constraints.dMax;
    }
  }
  if (constraints.muNet && constraints.rReqNetNom !== undefined) {
    const mu = weights.reduce(
      (sum, weight, i) => sum + weight * (constraints.muNet?.[i] ?? 0),
      0,
    );
    if (mu < constraints.rReqNetNom - ALLOCATION_TOL) {
      violation += constraints.rReqNetNom - mu;
    }
  }
  if (constraints.maxFxShare !== undefined) {
    const fx = weights[3] ?? 0;
    if (fx > constraints.maxFxShare + ALLOCATION_TOL) violation += fx - constraints.maxFxShare;
  }
  if (constraints.almFloor !== undefined) {
    const liquidity = (weights[0] ?? 0) + (weights[6] ?? 0);
    if (liquidity < constraints.almFloor - ALLOCATION_TOL) {
      violation += constraints.almFloor - liquidity;
    }
  }
  if (constraints.stressLossRows && constraints.stressDTest !== undefined) {
    for (const lossRow of constraints.stressLossRows) {
      const loss = weights.reduce(
        (sum, weight, i) => sum + weight * (lossRow[i] ?? 0),
        0,
      );
      if (loss > constraints.stressDTest + ALLOCATION_TOL) {
        violation += loss - constraints.stressDTest;
      }
    }
  }
  return violation;
}

/** Violation of rounded percents against duration/μ constraints (0 when absent). */
export function allocationConstraintViolation(
  allocation: Allocation,
  constraints: AllocationConstraints,
): number {
  const percent = ASSET_ORDER.map((id) => allocation[id] ?? 0);
  return constraintViolation(percent, constraints);
}

function l1SwapDelta(exact: number[], current: number[], from: number, to: number): number {
  const before = Math.abs((current[from] ?? 0) - (exact[from] ?? 0))
    + Math.abs((current[to] ?? 0) - (exact[to] ?? 0));
  const after = Math.abs((current[from] ?? 0) - 1 - (exact[from] ?? 0))
    + Math.abs((current[to] ?? 0) + 1 - (exact[to] ?? 0));
  return after - before;
}

function improveConstraints(
  initial: number[],
  exact: number[],
  low: number[],
  high: number[],
  constraints: AllocationConstraints,
): number[] {
  if (!constraints.durations && !constraints.muNet && !constraints.stressLossRows
    && constraints.maxFxShare === undefined && constraints.almFloor === undefined) {
    return initial;
  }
  const current = [...initial];
  let currentViolation = constraintViolation(current, constraints);
  for (let step = 0; step < MAX_SWAPS && currentViolation > ALLOCATION_TOL; step += 1) {
    let bestFrom = -1;
    let bestTo = -1;
    let bestViolation = currentViolation;
    let bestL1 = Number.POSITIVE_INFINITY;
    for (let from = 0; from < current.length; from += 1) {
      if (current[from]! <= (low[from] ?? 0)) continue;
      for (let to = 0; to < current.length; to += 1) {
        if (from === to || current[to]! >= (high[to] ?? PERCENT)) continue;
        const candidate = [...current];
        candidate[from] = candidate[from]! - 1;
        candidate[to] = candidate[to]! + 1;
        const violation = constraintViolation(candidate, constraints);
        if (violation >= currentViolation - 1e-12) continue;
        const l1 = l1SwapDelta(exact, current, from, to);
        if (violation < bestViolation - 1e-12
          || (Math.abs(violation - bestViolation) <= 1e-12 && l1 < bestL1 - 1e-12)) {
          bestFrom = from;
          bestTo = to;
          bestViolation = violation;
          bestL1 = l1;
        }
      }
    }
    if (bestFrom < 0 || bestTo < 0) break;
    current[bestFrom] = current[bestFrom]! - 1;
    current[bestTo] = current[bestTo]! + 1;
    currentViolation = bestViolation;
  }
  return current;
}

/** Whole-percent allocation preserving bounds and active duration/return constraints. */
export function constrainedAllocation(
  weights: Weights,
  constraints: AllocationConstraints = {},
): Allocation {
  const exact = ASSET_ORDER.map((id) => (weights[id] ?? 0) * PERCENT);
  const { low, high } = integerBounds(constraints.bounds);
  const rounded = improveConstraints(
    largestRemainder(exact, low, high),
    exact,
    low,
    high,
    constraints,
  );
  const allocation = {} as Allocation;
  ASSET_ORDER.forEach((id, i) => { allocation[id] = rounded[i] ?? 0; });
  return allocation;
}
