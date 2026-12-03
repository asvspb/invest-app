/**
 * @fileoverview Pure gates pipeline for the advisor tab (Iteration 1 §7, Iteration 2 §4).
 * Runs the canonical stress, bootstrap, reverse stress and optimizers; returns the gate
 * report, candidate weights and thresholds. No Vue, DOM, network or Worker APIs.
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import {
  ASSET_PARAMS,
  BOOTSTRAP_EPISODE_ID,
  CLASS_CORRELATIONS,
  HISTORICAL_EPISODES,
  boundsVectors,
} from "./portfolio-presets";
import { correlationFromCovariance, covarianceFromCorrelation } from "./portfolio-matrix";
import { computeCovarianceSet, computeEulerRiskBudget } from "./portfolio-stats";
import { deriveRiskProfile } from "./portfolio-profile";
import {
  BOOTSTRAP_SEED,
  EXPRESS_PATHS,
  FULL_PATHS,
  computeReverseStress,
  evalHistoricalDrawdown,
  evaluateGates,
  portfolioReturnSeries,
  runBlockBootstrap,
  runCalibratedStress,
} from "./portfolio-stress";
import {
  boundViolations,
  computeBootstrapWeightBands,
  solveErc,
  solveHrp,
  solveMinCvar,
} from "./portfolio-optimizer";
import { buildGateInputs } from "./portfolio-gate-inputs";
import type { AssetClassId } from "./advisor-types";
import type {
  CanonicalStressReport,
  OptimizerResult,
  RiskProfileInput,
  Weights,
} from "./portfolio-types";

const ADVISOR_TAX = 0.13;
const RATE_SHOCK_STEP = 0.03;
const DURATION_SAFETY = 0.6;
const BAND_SAMPLES = 24;
const MAX_CORRELATION = 0.95;
const STRESS_COVARIANCE_CONFIG = { parametricLift: 0.3, parametricVolMultiplier: 1.5 };

const VOLS = ASSET_ORDER.map((id) => ASSET_PARAMS[id].annualVol);
const CALM_SIGMA = covarianceFromCorrelation(CLASS_CORRELATIONS, VOLS);
const MU = ASSET_ORDER.map((id) => ASSET_PARAMS[id].muNet);
const DURATIONS = ASSET_ORDER.map((id) => ASSET_PARAMS[id].durationYears);
const DURATION_RECORD = Object.fromEntries(
  ASSET_ORDER.map((id) => [id, ASSET_PARAMS[id].durationYears]),
) as Record<AssetClassId, number>;
const MAX_MU_NET = Math.max(...MU);
const EPISODE = HISTORICAL_EPISODES.find((item) => item.id === BOOTSTRAP_EPISODE_ID)
  ?? HISTORICAL_EPISODES[0]!;
const SCENARIOS = Array.from(
  { length: EPISODE.observations },
  (_, t) => ASSET_ORDER.map((id) => EPISODE.returns[id]?.[t] ?? 0),
);
const COVARIANCE_SET = computeCovarianceSet(SCENARIOS, STRESS_COVARIANCE_CONFIG);
const STRESS_SIGMA = COVARIANCE_SET.stress;

function perturbedSigma(): number[][] {
  const correlations = correlationFromCovariance(CALM_SIGMA).map((row) => [...row]);
  for (let i = 0; i < correlations.length; i += 1) {
    for (let j = i + 1; j < correlations.length; j += 1) {
      const lifted = Math.min(MAX_CORRELATION, (correlations[i]?.[j] ?? 0) + 0.2);
      correlations[i]![j] = lifted;
      correlations[j]![i] = lifted;
    }
  }
  return covarianceFromCorrelation(correlations, VOLS);
}

const PERTURBED_SIGMA = perturbedSigma();

export interface GatesRunRequest {
  mode: "express" | "full";
  weights: Weights;
  profile: RiskProfileInput;
  keyRatePercent: number;
}

export interface GatesThresholds { dCapacity: number; dTolerance: number; dTest: number; }

export interface GatesRunResult {
  report: CanonicalStressReport;
  options: OptimizerResult[];
  thresholds: GatesThresholds;
  bootstrapLabel: string;
}

/** Worker protocol shared by the composable and the worker module. */
export interface GatesWorkerRequest extends GatesRunRequest { runId: number; }

export interface GatesWorkerResponse {
  runId: number;
  result?: GatesRunResult;
  error?: string;
}

const vector = (weights: Weights): number[] => ASSET_ORDER.map((id) => weights[id] ?? 0);

function buildOptimizers(rReqNetNom: number, dMax: number): OptimizerResult[] {
  const bounds = boundsVectors();
  const bandOptions = {
    seed: BOOTSTRAP_SEED,
    samples: BAND_SAMPLES,
    bounds,
    sigma: STRESS_SIGMA,
    covarianceOf: (rows: number[][]) => computeCovarianceSet(rows, STRESS_COVARIANCE_CONFIG).stress,
  };
  const cvar = solveMinCvar(SCENARIOS, MU, rReqNetNom, DURATIONS, dMax, bounds);
  const erc = solveErc(STRESS_SIGMA, undefined, bounds);
  const hrp = solveHrp(STRESS_SIGMA, bounds);
  const ercBands = computeBootstrapWeightBands("ERC", SCENARIOS, bandOptions);
  const hrpBands = computeBootstrapWeightBands("HRP", SCENARIOS, bandOptions);
  const option = (
    method: "ERC" | "HRP" | "CVAR",
    candidate: Weights,
    low: Weights,
    high: Weights,
    feasible = true,
    violations: string[] = [],
  ): OptimizerResult => ({
    method,
    weights: candidate,
    bandLow: low,
    bandHigh: high,
    expectedNetReturn: ASSET_ORDER.reduce((sum, id) => sum + (candidate[id] ?? 0) * ASSET_PARAMS[id].muNet, 0),
    worstStressLoss: runCalibratedStress(candidate).worstLoss,
    feasible,
    violations,
  });
  const ercViolations = boundViolations(vector(erc), bounds);
  const hrpViolations = boundViolations(vector(hrp), bounds);
  return [
    option("ERC", erc, ercBands.bandLow, ercBands.bandHigh, ercViolations.length === 0, ercViolations),
    option("HRP", hrp, hrpBands.bandLow, hrpBands.bandHigh, hrpViolations.length === 0, hrpViolations),
    option("CVAR", cvar.weights, cvar.weights, cvar.weights, cvar.feasible, cvar.violations),
  ];
}

/** Canonical gates pipeline; the only entry point used by the Worker and the fallback. */
export function runGates(request: GatesRunRequest): GatesRunResult {
  const { weights, profile, mode, keyRatePercent } = request;
  const riskFreeNet = (keyRatePercent / 100) * (1 - ADVISOR_TAX);
  const derivedRisk = deriveRiskProfile(profile, riskFreeNet, MAX_MU_NET);
  const dMax = DURATION_SAFETY * derivedRisk.dTest / RATE_SHOCK_STEP;

  const historical = evalHistoricalDrawdown(weights);
  const bootstrap = runBlockBootstrap(
    portfolioReturnSeries(weights, EPISODE),
    derivedRisk.dStop,
    { mode, paths: mode === "express" ? EXPRESS_PATHS : FULL_PATHS, horizonYears: profile.horizonYears },
  );
  const synthetic = runCalibratedStress(weights);
  const reverse = computeReverseStress(weights, MU, STRESS_SIGMA, derivedRisk.dStop);
  const riskBudget = computeEulerRiskBudget(weights, STRESS_SIGMA, SCENARIOS, DURATION_RECORD);

  const report = evaluateGates(buildGateInputs({
    weights,
    profile,
    derivedRisk,
    maxDurationYears: dMax,
    historicalWorstMdd: historical.worstMdd,
    bootstrapProbExceedStop: bootstrap.probExceedStop,
    bootstrapCvar95Mdd: bootstrap.cvar95Mdd,
    syntheticWorstLoss: synthetic.worstLoss,
    reverseStress: reverse,
    perturbedSigma: PERTURBED_SIGMA,
    annualVols: VOLS,
    muNet: MU,
    riskBudget,
  }));
  return {
    report,
    options: buildOptimizers(derivedRisk.rReqNetNom, dMax),
    thresholds: {
      dCapacity: derivedRisk.dCapacity,
      dTolerance: profile.dTolerance,
      dTest: derivedRisk.dTest,
    },
    bootstrapLabel: mode === "express"
      ? "Предварительный экспресс-расчёт: 1 000 траекторий (нажмите «Полный прогон»)"
      : "Полный прогон: 10 000 траекторий",
  };
}
