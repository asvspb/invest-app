/**
 * @fileoverview Portfolio statistics facade: sample covariance, covariance set,
 * and Euler risk budget. Shrinkage/stress estimators live in portfolio-shrinkage.
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import type { AssetClassId } from "./advisor-types";
import {
  TRADING_DAYS_PER_YEAR,
  dot,
  matVec,
  sampleCovariance,
  type Matrix,
  type SampleCovariance,
} from "./portfolio-matrix";
import {
  buildStressCovariance,
  ledoitWolfShrinkage,
} from "./portfolio-shrinkage";
import { exactCvarAndSubgradient } from "./portfolio-cvar";
import type {
  CovarianceResult,
  RiskContributionReport,
  StressCovarianceConfig,
  Weights,
} from "./portfolio-types";

export { buildStressCovariance, ledoitWolfShrinkage };

const ZERO_WEIGHTS: Weights = {
  money_market: 0,
  ofz_pd_ladder: 0,
  corporate_bonds: 0,
  replacement_bonds: 0,
  gold: 0,
  index_equities: 0,
  bank_deposits: 0,
};

/** Annualized sample covariance and arithmetic means. */
export function computeSampleCovariance(
  returnsMatrix: number[][],
): SampleCovariance {
  return sampleCovariance(returnsMatrix, TRADING_DAYS_PER_YEAR);
}

/** Full covariance set used by the stress report. */
export function computeCovarianceSet(
  returnsMatrix: number[][],
  config?: StressCovarianceConfig,
): CovarianceResult {
  const shrinkage = ledoitWolfShrinkage(returnsMatrix);
  const stress = buildStressCovariance(shrinkage.ledoitWolf, returnsMatrix, config);
  return {
    sample: shrinkage.sample,
    ledoitWolf: shrinkage.ledoitWolf,
    stress: stress.stress,
    shrinkageDelta: shrinkage.shrinkageDelta,
    stressMode: stress.mode,
    crisisDays: stress.crisisDays,
  };
}

function weightsVector(weights: Weights): number[] {
  return ASSET_ORDER.map((id) => weights[id] ?? 0);
}

function emptyWeights(): Weights {
  return { ...ZERO_WEIGHTS };
}

/**
 * Volatility and CVaR Euler contributions. Both vectors sum to 1 when the
 * corresponding portfolio risk is non-zero.
 */
export function computeEulerRiskBudget(
  weights: Weights,
  sigma: Matrix,
  scenarioReturns: number[][],
  durations: Record<AssetClassId, number>,
  alpha = 0.95,
): RiskContributionReport {
  const w = weightsVector(weights);
  const sigmaW = matVec(sigma, w);
  const variance = dot(w, sigmaW);
  const rcVol = emptyWeights();
  const rcCvar = emptyWeights();

  if (variance > 0) {
    ASSET_ORDER.forEach((id, index) => {
      rcVol[id] = (w[index] ?? 0) * (sigmaW[index] ?? 0) / variance;
    });
  }

  for (const row of scenarioReturns) {
    if (row.length !== ASSET_ORDER.length) {
      throw new Error(
        `computeEulerRiskBudget: scenario row length ${row.length} `
        + `does not match ${ASSET_ORDER.length} asset classes`,
      );
    }
  }
  const exact = exactCvarAndSubgradient(w, scenarioReturns, alpha);
  const cvarValue = exact.cvar > 1e-12 ? exact.cvar : 0;
  if (cvarValue > 0) {
    ASSET_ORDER.forEach((id, assetIndex) => {
      // exact.grad = −Σ q_s r_s, which is the weighted tail loss per asset.
      rcCvar[id] = (w[assetIndex] ?? 0) * (exact.grad[assetIndex] ?? 0) / cvarValue;
    });
  }

  const cvarValues = ASSET_ORDER.map((id) => rcCvar[id]);
  const portfolioDuration = ASSET_ORDER.reduce(
    (sum, id) => sum + (weights[id] ?? 0) * (durations[id] ?? 0),
    0,
  );
  return {
    volAnnual: Math.sqrt(Math.max(0, variance)),
    cvar95: cvarValue,
    rcVol,
    rcCvar,
    portfolioDuration,
    maxFactorCvarShare: Math.max(0, ...cvarValues),
    equityCvarShare: rcCvar.index_equities,
  };
}
