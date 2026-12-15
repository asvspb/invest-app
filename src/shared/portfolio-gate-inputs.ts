/**
 * @fileoverview Canonical GateInputs assembly and the G7 perturbation model.
 * SE(μ̂) = σ / √T with T = 20 years (methodology §1.2, item 3: SE ≈ 5.5 п.п. for equities),
 * not the daily σ/√252 used before. Pure functions.
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import {
  correlationFromCovariance,
  covarianceFromCorrelation,
  dot,
  isPositiveDefinite,
  symmetrize,
  type Matrix,
} from "./portfolio-matrix";
import {
  ASSET_PARAMS,
  WEIGHT_BOUNDS,
  embedMarketSigma,
  extractMarketSigma,
} from "./portfolio-presets";
import type { GateInputs } from "./portfolio-gates";
import { portfolioNetReturnAfterTaxAndFees } from "./portfolio-tax-bridge";
import type { MuByClass } from "./portfolio-mu";
import type {
  GateStatus,
  ReverseStressResult,
  RiskContributionReport,
  RiskProfileDerived,
  RiskProfileInput,
  Weights,
} from "./portfolio-types";

export const MDD_Z = 2.5;
export const CALIBRATION_YEARS = 20;
const CORR_SHOCK = 0.2;
const MAX_CORRELATION = 0.95;
const PSD_SHRINK_STEPS = 20;

export function volsFromSigma(sigma: readonly (readonly number[])[]): number[] {
  return sigma.map((row, i) => Math.sqrt(Math.max(0, row[i] ?? 0)));
}

/** G7 perturbation on the 6×6 market block with iterative PSD shrink-to-diagonal. */
export function perturbedSigmaFrom(sigma: readonly (readonly number[])[]): number[][] {
  const sigmaMarket = extractMarketSigma(sigma as number[][]);
  const vols = volsFromSigma(sigmaMarket);
  const correlations = correlationFromCovariance(sigmaMarket).map((row) => [...row]);
  for (let i = 0; i < correlations.length; i += 1) {
    correlations[i]![i] = 1;
    for (let j = i + 1; j < correlations.length; j += 1) {
      const lifted = Math.min(MAX_CORRELATION, (correlations[i]?.[j] ?? 0) + CORR_SHOCK);
      correlations[i]![j] = lifted;
      correlations[j]![i] = lifted;
    }
  }
  const base = symmetrize(covarianceFromCorrelation(correlations, vols));
  let candidate = base;
  for (let step = 0; step <= PSD_SHRINK_STEPS; step += 1) {
    const lambda = step / PSD_SHRINK_STEPS;
    candidate = base.map((row, i) => row.map((value, j) => (
      i === j ? value : (1 - lambda) * value
    )));
    if (isPositiveDefinite(candidate)) return embedMarketSigma(candidate);
  }
  return embedMarketSigma(candidate);
}

/** Standard error of the annual mean: σ / √T. */
export function standardErrors(annualVols: number[], years = CALIBRATION_YEARS): number[] {
  const horizon = Math.max(1, years);
  return annualVols.map((vol) => vol / Math.sqrt(horizon));
}

/** Worst of the parametric (μ − 1 SE, ρ + 0.20) loss and the calibrated synthetic stress. */
export function perturbedWorstLoss(
  weights: Weights,
  muNet: number[],
  annualVols: number[],
  perturbedSigma: Matrix,
  syntheticWorstLoss: number,
  z = MDD_Z,
): number {
  const w = ASSET_ORDER.map((id) => weights[id] ?? 0);
  const standardError = standardErrors(annualVols);
  const loweredMean = muNet.map((value, i) => value - (standardError[i] ?? 0));
  const mean = dot(w, loweredMean);
  const variance = dot(w, perturbedSigma.map((row) => dot(row, w)));
  const parametricLoss = Math.max(0, -(mean - z * Math.sqrt(Math.max(0, variance))));
  return Math.max(parametricLoss, syntheticWorstLoss);
}

export interface GateAssembly {
  weights: Weights;
  profile: RiskProfileInput;
  derivedRisk: RiskProfileDerived;
  /** Duration ceiling D_max from the rate-shock budget. */
  maxDurationYears: number;
  historicalWorstMdd: number;
  bootstrapProbExceedStop: number;
  bootstrapCvar95Mdd: number;
  bootstrapWindowRu?: string;
  syntheticWorstLoss: number;
  reverseStress: ReverseStressResult;
  /** Covariance with ρ + 0.20 for G7. */
  perturbedSigma: Matrix;
  annualVols: number[];
  /** §6.1 μ_net vector; defaults to ASSET_PARAMS so G2 and the CVaR solver never diverge. */
  muNet?: number[];
  riskBudget: RiskContributionReport;
  validationWindowMode?: "split_holdout" | "in_sample";
  optimizationWindowLabelRu?: string;
  validationWindowLabelRu?: string;
  dataAxisStatus?: GateStatus;
  /** TD-41: when present, G2 uses the accurate 363-ФЗ net return instead of the linear μ_eff dot. */
  taxContext?: { mu: MuByClass; keyRatePercent: number };
}

export function buildGateInputs(assembly: GateAssembly): GateInputs {
  const { weights, profile, derivedRisk, riskBudget } = assembly;
  const muNet = assembly.muNet ?? ASSET_ORDER.map((id) => ASSET_PARAMS[id].muNet);
  // G2, G7 and Min-CVaR share the same net-after-costs scale: μ_eff = μ_net − feeDrag.
  const muEff = muNet.map((value) => value - profile.feeDrag);
  const expectedNetReturn = assembly.taxContext
    ? portfolioNetReturnAfterTaxAndFees(weights, profile, assembly.taxContext.mu, assembly.taxContext.keyRatePercent)
    : ASSET_ORDER.reduce(
      (sum, id, i) => sum + (weights[id] ?? 0) * (muEff[i] ?? 0),
      0,
    );
  return {
    weights,
    bounds: WEIGHT_BOUNDS,
    portfolioDuration: riskBudget.portfolioDuration,
    maxDurationYears: assembly.maxDurationYears,
    fxShare: weights.replacement_bonds,
    maxFxShare: profile.maxFxShare,
    maxFactorCvarShare: riskBudget.maxFactorCvarShare,
    maxSingleFactorCvarShare: profile.maxSingleFactorCvarShare,
    equityCvarShare: riskBudget.equityCvarShare,
    maxEquityCvarShare: profile.maxEquityCvarShare,
    expectedNetReturn,
    rReqNetNom: derivedRisk.rReqNetNom,
    dStop: derivedRisk.dStop,
    dTest: derivedRisk.dTest,
    historicalWorstMdd: assembly.historicalWorstMdd,
    bootstrapProbExceedStop: assembly.bootstrapProbExceedStop,
    bootstrapCvar95Mdd: assembly.bootstrapCvar95Mdd,
    ...(assembly.bootstrapWindowRu ? { bootstrapWindowRu: assembly.bootstrapWindowRu } : {}),
    syntheticWorstLoss: assembly.syntheticWorstLoss,
    reverseStress: assembly.reverseStress,
    perturbedWorstLoss: perturbedWorstLoss(
      weights,
      muEff,
      assembly.annualVols,
      assembly.perturbedSigma,
      assembly.syntheticWorstLoss,
    ),
    riskBudget,
    ...(assembly.validationWindowMode ? { validationWindowMode: assembly.validationWindowMode } : {}),
    ...(assembly.optimizationWindowLabelRu ? { optimizationWindowLabelRu: assembly.optimizationWindowLabelRu } : {}),
    ...(assembly.validationWindowLabelRu ? { validationWindowLabelRu: assembly.validationWindowLabelRu } : {}),
    ...(assembly.dataAxisStatus ? { dataAxisStatus: assembly.dataAxisStatus } : {}),
  };
}
