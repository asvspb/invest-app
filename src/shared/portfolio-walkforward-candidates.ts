/**
 * @fileoverview Ready-made Min-CVaR walk-forward candidate (Batch 3 §3.5): solves the
 * cutting-plane LP strictly on `trainRows` passed by walkForwardOos — no look-ahead.
 */

import { ASSET_ORDER } from "./advisor-order";
import { boundsVectors, marketDurationVector } from "./portfolio-presets";
import type { Matrix } from "./portfolio-matrix";
import { solveMinCvar } from "./portfolio-optimizer";
import type { WalkCandidate } from "./portfolio-walkforward";
import type { Weights } from "./portfolio-types";

export interface MinCvarCandidateParams {
  name?: string;
  /** Профильный порог доходности (μ_net, годовые); 0 — чистый Min-CVaR без цели. */
  rTarget?: number;
  /** Потолок рыночной дюрации (годы). */
  dMax?: number;
  /** Ограничение FX-доли (замещающие облигации), доля. */
  maxFxShare?: number;
  /** ALM-пол ликвидности: w_money_market + w_bank_deposits ≥ floor. */
  almFloor?: number;
}

/** Deterministic Min-CVaR candidate: solve(mu, sigma, trainRows) on the training slice. */
export function createMinCvarWalkCandidate(params: MinCvarCandidateParams = {}): WalkCandidate {
  return {
    name: params.name ?? "min_cvar",
    solve: (mu: number[], _sigma: Matrix, trainRows?: number[][]): Weights => {
      const scenarios = trainRows ?? [];
      if (scenarios.length === 0) {
        // Без обучающих сценариев честнее вернуть равные веса, чем решать LP на пустоте.
        const equal = {} as Weights;
        for (const id of ASSET_ORDER) equal[id] = 1 / ASSET_ORDER.length;
        return equal;
      }
      const solution = solveMinCvar(scenarios, mu, params.rTarget ?? 0, marketDurationVector(), params.dMax ?? 1.5, boundsVectors(), {
        ...(params.maxFxShare !== undefined ? { maxFxShare: params.maxFxShare } : {}),
        ...(params.almFloor !== undefined ? { almFloor: params.almFloor } : {}),
      });
      // Недостижимый LP возвращает fallback-точку — она валидна (симплекс, в границах),
      // но по ТЗ при feasible === false откатываемся на равные веса.
      const sum = ASSET_ORDER.reduce((acc, id) => acc + (solution.weights[id] ?? 0), 0);
      const valid = solution.feasible
        && Number.isFinite(sum) && Math.abs(sum - 1) < 1e-6;
      if (!valid) {
        const equal = {} as Weights;
        for (const id of ASSET_ORDER) equal[id] = 1 / ASSET_ORDER.length;
        return equal;
      }
      return solution.weights;
    },
  };
}

/** Полуоборот |w_new − w_old|/2 — утилита для тестов и отчётности по обороту. */
export function turnoverOf(weights: Weights, previous: Weights): number {
  return ASSET_ORDER.reduce(
    (sum, id) => sum + Math.abs((weights[id] ?? 0) - (previous[id] ?? 0)), 0,
  ) / 2;
}

export function weightsSum(weights: Weights): number {
  return ASSET_ORDER.reduce((sum, id) => sum + (weights[id] ?? 0), 0);
}
