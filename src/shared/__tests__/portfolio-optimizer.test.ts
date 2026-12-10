import { describe, expect, it } from "vitest";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import {
  MAX_DYKSTRA_ITERS,
  computeBootstrapWeightBands,
  optimizerAllocation,
  projectDykstra,
  projectSimplex,
  solveErc,
  solveHrp,
  solveMinCvar,
  weightsToAllocation,
  type Bounds,
} from "@shared/portfolio-optimizer";
import { dot } from "@shared/portfolio-matrix";
import {
  BOOTSTRAP_EPISODE_ID,
  HISTORICAL_EPISODES,
  boundsVectors,
} from "@shared/portfolio-presets";
import { computeCovarianceSet } from "@shared/portfolio-stats";
import type { OptimizerResult, Weights } from "@shared/portfolio-types";

const diagonalSigma = (vols: number[], rho = 0.2): number[][] => vols.map(
  (vi, i) => vols.map((vj, j) => (i === j ? vi * vi : rho * vi * vj)),
);

/** Real 2022 stress covariance (USD/gold rose while OFZ and equities fell). */
const stressCovariance = (): number[][] => {
  const episode = HISTORICAL_EPISODES.find((item) => item.id === BOOTSTRAP_EPISODE_ID)
    ?? HISTORICAL_EPISODES[0]!;
  const scenarios = Array.from(
    { length: episode.observations },
    (_, t) => ASSET_ORDER.map((id) => episode.returns[id]?.[t] ?? 0),
  );
  return computeCovarianceSet(scenarios, { parametricLift: 0.3, parametricVolMultiplier: 1.5 }).stress;
};

const vector = (weights: Weights): number[] => ASSET_ORDER.map((id) => weights[id] ?? 0);

const riskContributions = (sigma: number[][], weights: number[]): number[] => {
  const sigmaW = sigma.map((row) => dot(row, weights));
  const variance = dot(weights, sigmaW);
  return weights.map((wi, i) => (wi * (sigmaW[i] ?? 0)) / variance);
};

describe("portfolio-optimizer: ERC", () => {
  it("equalizes volatility risk contributions for equal budgets", () => {
    const sigma = diagonalSigma([0.01, 0.06, 0.05, 0.12, 0.2, 0.24, 0.01]);
    const weights = solveErc(sigma);
    const contributions = riskContributions(sigma, vector(weights));
    for (const rc of contributions) expect(rc).toBeCloseTo(1 / ASSET_ORDER.length, 2);
    expect(vector(weights).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  });

  it("stays at equal risk on a diagonal matrix (rho = 0), where the old fixed point oscillated", () => {
    const sigma = diagonalSigma([0.01, 0.06, 0.05, 0.12, 0.2, 0.24, 0.01], 0);
    const contributions = riskContributions(sigma, vector(solveErc(sigma)));
    for (const rc of contributions) expect(rc).toBeCloseTo(1 / ASSET_ORDER.length, 4);
  });

  it("stays at equal risk on the real 2022 stress covariance with negative correlations", () => {
    const sigma = stressCovariance();
    const weights = vector(solveErc(sigma));
    expect(weights.every((value) => value > 0.005)).toBe(true);
    for (const rc of riskContributions(sigma, weights)) {
      expect(rc).toBeCloseTo(1 / ASSET_ORDER.length, 2);
    }
  });

  it("preserves equal risk contributions among free classes under policy bounds", () => {
    const sigma = stressCovariance();
    const policy = boundsVectors();
    const weights = solveErc(sigma, undefined, policy);
    const w = vector(weights);
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 8);
    w.forEach((value, i) => {
      expect(value).toBeGreaterThanOrEqual((policy.low[i] ?? 0) - 1e-8);
      expect(value).toBeLessThanOrEqual((policy.high[i] ?? 1) + 1e-8);
    });
    expect(weights.money_market).toBeCloseTo(0.5, 4);
    expect(weights.bank_deposits).toBeCloseTo(0.15, 4);
    const rc = riskContributions(sigma, w);
    const freeRc = [rc[1]!, rc[2]!, rc[3]!, rc[4]!, rc[5]!];
    expect(Math.max(...freeRc) - Math.min(...freeRc)).toBeLessThan(1e-4);
  });

  it("preserves unequal risk-budget ratios among free classes under bounds", () => {
    const sigma = diagonalSigma([0.01, 0.06, 0.05, 0.12, 0.2, 0.24, 0.01], 0.2);
    const policy = boundsVectors();
    const budgets = [0.05, 0.1, 0.2, 0.2, 0.2, 0.2, 0.05];
    const weights = solveErc(sigma, budgets, policy);
    const w = vector(weights);
    const rc = riskContributions(sigma, w);
    const freeRatios = [1, 2, 3, 4, 5]
      .filter((i) => w[i]! > (policy.low[i] ?? 0) + 1e-6 && w[i]! < (policy.high[i] ?? 1) - 1e-6)
      .map((i) => rc[i]! / budgets[i]!);
    expect(freeRatios.length).toBeGreaterThanOrEqual(4);
    expect(Math.max(...freeRatios) - Math.min(...freeRatios)).toBeLessThan(1e-3);
  });

  it("respects an explicit risk-budget vector", () => {
    const sigma = diagonalSigma([0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35]);
    const budgets = [0.4, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1];
    const weights = solveErc(sigma, budgets);
    const contributions = riskContributions(sigma, vector(weights));
    expect(contributions[0]).toBeCloseTo(0.4, 2);
  });

  it("gives zero weight to a zero risk budget without NaN", () => {
    const sigma = diagonalSigma([0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35]);
    const budgets = [0, 1, 1, 1, 1, 1, 1];
    const weights = vector(solveErc(sigma, budgets));
    expect(weights[0]).toBeCloseTo(0, 12);
    expect(weights.every((value) => Number.isFinite(value))).toBe(true);
    expect(weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  });
});

describe("portfolio-optimizer: HRP", () => {
  const bounds: Bounds = {
    low: ASSET_ORDER.map(() => 0),
    high: ASSET_ORDER.map((id) => (id === "bank_deposits" ? 0.15 : 0.5)),
  };

  it("returns normalized non-negative weights and favours lower volatility", () => {
    const sigma = diagonalSigma([0.05, 0.1, 0.12, 0.15, 0.18, 0.3, 0.06], 0.2);
    const weights = solveHrp(sigma);
    const w = vector(weights);
    expect(w.every((value) => value >= -1e-12)).toBe(true);
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    expect(weights.money_market).toBeGreaterThan(weights.index_equities);
  });

  it("honours policy boxes when they are supplied", () => {
    const sigma = diagonalSigma([0.01, 0.06, 0.05, 0.12, 0.2, 0.24, 0.12]);
    const w = vector(solveHrp(sigma, bounds));
    w.forEach((value, i) => {
      expect(value).toBeGreaterThanOrEqual((bounds.low[i] ?? 0) - 1e-6);
      expect(value).toBeLessThanOrEqual((bounds.high[i] ?? 1) + 1e-6);
    });
  });
});

describe("portfolio-optimizer: minimum CVaR", () => {
  const scenarios = Array.from({ length: 240 }, (_, t) => {
    const shock = t % 12 === 0 ? -0.12 : 0.004 + 0.001 * Math.sin(t);
    return ASSET_ORDER.map((_, j) => (j === 0 ? 0.0002 : shock * (1 + 0.05 * j)));
  });
  const muNet = ASSET_ORDER.map(() => 0.09);
  const durations = ASSET_ORDER.map(() => 1.5);
  const bounds: Bounds = {
    low: ASSET_ORDER.map(() => 0),
    high: ASSET_ORDER.map(() => 1),
  };

  const equal = ASSET_ORDER.map(() => 1 / ASSET_ORDER.length);
  const equalLosses = scenarios.map((row) => -dot(row, equal)).sort((a, b) => a - b);
  const tailStart = Math.floor(equalLosses.length * 0.95);
  const equalCvar = equalLosses.slice(tailStart).reduce((a, b) => a + b, 0)
    / (equalLosses.length - tailStart);

  it("beats or matches the equal-weight CVaR and obeys duration", () => {
    const solution = solveMinCvar(scenarios, muNet, 0, durations, 3, bounds);
    expect(solution.cvar95).toBeLessThanOrEqual(equalCvar + 1e-9);
    expect(dot(vector(solution.weights), durations)).toBeLessThanOrEqual(3 + 1e-6);
    expect(solution.feasible).toBe(true);
    expect(solution.violations).toHaveLength(0);
  });

  it("never returns a violating point as feasible when return and duration bind", () => {
    // Two of the four r_req values are unreachable inside the boxes, so the solver now runs the
    // full 300-step loop for them (patience never stops before an admissible point exists).
    // That is ~4 s of honest work — hence the explicit timeout instead of the 5 s default.
    const tiltedMu = [0.1218, 0.13485, 0.14616, 0.07395, 0.0957, 0.0957, 0.12267];
    const tiltedDurations = [0.1, 3.1, 2.2, 3, 0, 0, 1];
    const policy: Bounds = {
      low: ASSET_ORDER.map(() => 0),
      high: [0.5, 0.6, 0.3, 0.2, 0.2, 0.3, 0.15],
    };
    for (const rReq of [0.1, 0.12, 0.14, 0.5]) {
      const solution = solveMinCvar(scenarios, tiltedMu, rReq, tiltedDurations, 1.5, policy);
      const w = vector(solution.weights);
      if (solution.feasible) {
        expect(dot(w, tiltedMu)).toBeGreaterThanOrEqual(rReq - 1e-6);
        expect(dot(w, tiltedDurations)).toBeLessThanOrEqual(1.5 + 1e-6);
        expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
      } else {
        expect(solution.violations.length).toBeGreaterThan(0);
      }
    }
  }, 20_000);

  it("reports violations instead of silently clipping when infeasible", () => {
    const tight: Bounds = { low: ASSET_ORDER.map(() => 0), high: ASSET_ORDER.map(() => 0.05) };
    const solution = solveMinCvar(scenarios, muNet, 0.5, durations, 0.01, tight);
    expect(solution.feasible).toBe(false);
    expect(solution.violations.length).toBeGreaterThan(0);
    const total = vector(solution.weights).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1, 6);
  });

  it("stays feasible when the optimum sits exactly on a policy box corner", () => {
    // Regression: the (simplex, box) Dykstra pair stalled here and returned
    // feasible = false with w_corporate_bonds a hair above 0.30.
    // Return is reachable only through the corporate cap: 0.30·0.30 + 0.70·0.10 = 0.16.
    const cornerMu = ASSET_ORDER.map((_, i) => (i === 2 ? 0.3 : 0.1));
    const flatDurations = ASSET_ORDER.map(() => 1);
    const policy: Bounds = {
      low: ASSET_ORDER.map(() => 0),
      high: [0.5, 0.6, 0.3, 0.2, 0.2, 0.3, 0.15],
    };
    const solution = solveMinCvar(scenarios, cornerMu, 0.16, flatDurations, 5, policy);
    const w = vector(solution.weights);
    expect(solution.feasible).toBe(true);
    expect(solution.violations).toEqual([]);
    expect(Math.abs(w.reduce((a, b) => a + b, 0) - 1)).toBeLessThan(1e-6);
    w.forEach((value, i) => {
      expect(value).toBeGreaterThanOrEqual((policy.low[i] ?? 0) - 1e-6);
      expect(value).toBeLessThanOrEqual((policy.high[i] ?? 1) + 1e-6);
    });
    expect(w[2]).toBeCloseTo(0.3, 6);
  });
});

describe("portfolio-optimizer: Dykstra projection", () => {
  it("enforces simplex and box without collapsing the vector", () => {
    const bounds: Bounds = {
      low: ASSET_ORDER.map(() => 0.02),
      high: ASSET_ORDER.map(() => 0.4),
    };
    const start = ASSET_ORDER.map((_, i) => (i === 0 ? 2 : -0.5));
    const { vector: projected, converged } = projectDykstra(start, [
      projectSimplex,
      (v) => v.map((value, i) => Math.min(bounds.high[i]!, Math.max(bounds.low[i]!, value))),
    ]);
    expect(converged).toBe(true);
    expect(projected.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    projected.forEach((value, i) => {
      expect(value).toBeGreaterThanOrEqual(bounds.low[i]! - 1e-9);
      expect(value).toBeLessThanOrEqual(bounds.high[i]! + 1e-9);
    });
    expect(MAX_DYKSTRA_ITERS).toBe(600);
  });

  it("reports converged = false when the convex sets do not intersect", () => {
    const infeasible: Bounds = {
      low: ASSET_ORDER.map(() => 0.6),
      high: ASSET_ORDER.map(() => 1),
    };
    const { converged } = projectDykstra(ASSET_ORDER.map(() => 0.5), [
      projectSimplex,
      (v) => v.map((value, i) => Math.min(infeasible.high[i]!, Math.max(infeasible.low[i]!, value))),
    ]);
    expect(converged).toBe(false);
  });
});

describe("portfolio-optimizer: bootstrap weight bands", () => {
  const returns = Array.from({ length: 120 }, (_, t) => ASSET_ORDER.map(
    (_, j) => 0.0005 * Math.sin((t + 1) * (j + 1) * 0.17) + 0.002 * (j + 1) / 7,
  ));
  const bounds: Bounds = {
    low: ASSET_ORDER.map(() => 0),
    high: ASSET_ORDER.map((id) => (id === "bank_deposits" ? 0.15 : 0.5)),
  };

  it("produces ordered [w25, w75] bands for ERC and HRP within the policy boxes", () => {
    for (const method of ["ERC", "HRP"] as const) {
      const bands = computeBootstrapWeightBands(method, returns, { seed: 20261202, samples: 20, bounds });
      for (const id of ASSET_ORDER) {
        expect(bands.bandLow[id]).toBeLessThanOrEqual(bands.bandHigh[id] + 1e-12);
        expect(bands.bandHigh[id]).toBeLessThanOrEqual(0.5 + 1e-6);
        expect(bands.weights[id]).toBeGreaterThanOrEqual(bands.bandLow[id] - 1e-12);
        expect(bands.weights[id]).toBeLessThanOrEqual(bands.bandHigh[id] + 1e-12);
      }
      const total = ASSET_ORDER.reduce((sum, id) => sum + bands.weights[id], 0);
      expect(total).toBeCloseTo(1, 8);
    }
  });
});

describe("portfolio-optimizer: allocation bridge", () => {
  const equalWeights = (): Weights => {
    const weights = {} as Weights;
    for (const id of ASSET_ORDER) weights[id] = 1 / ASSET_ORDER.length;
    return weights;
  };
  const candidate = (feasible: boolean): OptimizerResult => {
    const weights = equalWeights();
    return {
      method: "ERC", weights, bandLow: weights, bandHigh: weights,
      expectedNetReturn: 0.1, worstStressLoss: 0.1, feasible, violations: [],
      pinnedShare: 0, cornered: false,
    };
  };

  it("rounds weights to whole percents summing to 100", () => {
    const allocation = weightsToAllocation(equalWeights());
    const total = ASSET_ORDER.reduce((sum, id) => sum + (allocation[id] ?? 0), 0);
    expect(total).toBe(100);
    expect(ASSET_ORDER.every((id) => Number.isInteger(allocation[id]))).toBe(true);
  });

  it("returns null for an infeasible candidate and an allocation for a feasible one", () => {
    expect(optimizerAllocation(candidate(false))).toBeNull();
    expect(optimizerAllocation(undefined)).toBeNull();
    const feasible = optimizerAllocation(candidate(true));
    expect(feasible).not.toBeNull();
    expect(ASSET_ORDER.reduce((sum, id) => sum + (feasible?.[id] ?? 0), 0)).toBe(100);
  });
});
