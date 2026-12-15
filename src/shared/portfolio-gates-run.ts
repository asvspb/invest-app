/**
 * @fileoverview Pure gates pipeline for the advisor tab (Iteration 1 §7, Iteration 2 §4).
 * Runs the canonical stress, bootstrap, reverse stress and optimizers; returns the gate
 * report, candidate weights and thresholds. No Vue, DOM, network or Worker APIs.
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import { boundsVectors, marketDurationVector } from "./portfolio-presets";
import { buildExpectedReturns, muInputsFor, muNetVector, riskFreeForwardNet } from "./portfolio-mu";
import { computeCovarianceSet, computeEulerRiskBudget } from "./portfolio-stats";
import { computeOptimizerReturnTarget, deriveRiskProfile } from "./portfolio-profile";
import {
  BOOTSTRAP_SEED,
  EXPRESS_PATHS,
  FULL_PATHS,
  buildStressLossRows,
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
  maxOverCappedSimplex,
  pinnedShare,
  solveErc,
  solveHrp,
  solveMinCvar,
} from "./portfolio-optimizer";
import { buildGateInputs, perturbedSigmaFrom, volsFromSigma } from "./portfolio-gate-inputs";
import {
  STRESS_COVARIANCE_CONFIG,
  contextFor,
  type GatesContext,
  type GatesHistory,
} from "./portfolio-gates-context";
import type {
  AdvisorReinvestConfig,
  AssetClassId,
} from "./advisor-types";
import type {
  CanonicalStressReport,
  Feasibility,
  OptimizerResult,
  RiskProfileDerived,
  RiskProfileInput,
  Weights,
} from "./portfolio-types";

export type { GatesHistory } from "./portfolio-gates-context";

export const RATE_SHOCK_STEP = 0.03;
export const DURATION_SAFETY = 0.6;
const BAND_SAMPLES_EXPRESS = 24;
/** §7.4: 200 ресэмплов только в полном прогоне — ERC/HRP дёшевы, CVaR с ними не гоняем. */
const BAND_SAMPLES_FULL = 200;
/** §7.4: доля классов на границах, после которой решение считается угловым. */
const CORNERED_SHARE = 0.5;

export const DURATIONS = marketDurationVector();
const DURATION_RECORD = Object.fromEntries(
  ASSET_ORDER.map((id, i) => [id, DURATIONS[i] ?? 0]),
) as Record<AssetClassId, number>;

export interface GatesRunRequest {
  mode: "express" | "full";
  weights: Weights;
  profile: RiskProfileInput;
  keyRatePercent: number;
  /** Live history matrix; null/absent falls back to the 2022 preset episode. */
  history?: GatesHistory | null;
  reinvest?: AdvisorReinvestConfig;
}

export interface GatesThresholds {
  dCapacity: number;
  dTolerance: number;
  dTest: number;
  feasibility: Feasibility;
}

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

interface OptimizerArgs {
  rOptTarget: number;
  dMax: number;
  context: GatesContext;
  muNet: number[];
  muEff: number[];
  samples: number;
  profile: RiskProfileInput;
  derivedRisk: RiskProfileDerived;
}

function buildOptimizers(args: OptimizerArgs): OptimizerResult[] {
  const { rOptTarget, dMax, context, muNet, muEff, samples, profile, derivedRisk } = args;
  const bounds = boundsVectors();
  const sigma = context.sigma;
  const bandOptions = {
    seed: BOOTSTRAP_SEED,
    samples,
    bounds,
    sigma,
    covarianceOf: (rows: number[][]) => computeCovarianceSet(rows, STRESS_COVARIANCE_CONFIG).stress,
  };
  const cvar = solveMinCvar(context.scenarios, muEff, rOptTarget, DURATIONS, dMax, bounds, {
    maxFxShare: profile.maxFxShare,
    almFloor: derivedRisk.almLiquidityFloor,
    stressLossRows: buildStressLossRows(),
    stressDTest: derivedRisk.dTest,
  });
  const erc = solveErc(sigma, undefined, bounds);
  const hrp = solveHrp(sigma, bounds);
  const ercBands = computeBootstrapWeightBands("ERC", context.scenarios, bandOptions);
  const hrpBands = computeBootstrapWeightBands("HRP", context.scenarios, bandOptions);
  const option = (
    method: "ERC" | "HRP" | "CVAR",
    candidate: Weights,
    low: Weights,
    high: Weights,
    feasible = true,
    violations: string[] = [],
    extra: Pick<OptimizerResult, "lpGap" | "targetReturnUsed"> = {},
  ): OptimizerResult => {
    const pinned = pinnedShare(vector(candidate), bounds);
    return {
      method,
      weights: candidate,
      bandLow: low,
      bandHigh: high,
      expectedNetReturn: ASSET_ORDER.reduce(
        (sum, id, i) => sum + (candidate[id] ?? 0) * (muNet[i] ?? 0),
        0,
      ),
      worstStressLoss: runCalibratedStress(candidate).worstLoss,
      feasible,
      violations,
      pinnedShare: pinned,
      cornered: pinned > CORNERED_SHARE,
      ...extra,
    };
  };
  const ercViolations = boundViolations(vector(erc), bounds);
  const hrpViolations = boundViolations(vector(hrp), bounds);
  return [
    option("ERC", erc, ercBands.bandLow, ercBands.bandHigh, ercViolations.length === 0, ercViolations),
    option("HRP", hrp, hrpBands.bandLow, hrpBands.bandHigh, hrpViolations.length === 0, hrpViolations),
    option("CVAR", cvar.weights, cvar.weights, cvar.weights, cvar.feasible, cvar.violations, {
      lpGap: cvar.lpGap, targetReturnUsed: cvar.targetReturnUsed,
    }),
  ];
}

/** Canonical gates pipeline; the only entry point used by the Worker and the fallback. */
export function runGates(request: GatesRunRequest): GatesRunResult {
  const { weights, profile, mode, keyRatePercent } = request;
  const context = contextFor(request.history);
  const muInputs = muInputsFor({
    horizonYears: profile.horizonYears,
    piRub: profile.expectedInflation,
    keyRatePercent,
    reinvest: request.reinvest,
  });
  const muNet = muNetVector(buildExpectedReturns(muInputs));
  const muEff = muNet.map((value) => value - profile.feeDrag);
  const riskFreeNet = riskFreeForwardNet(muInputs);
  const maxFeasibleNetEff = maxOverCappedSimplex(muEff, boundsVectors());
  const derivedRisk = deriveRiskProfile(profile, riskFreeNet, maxFeasibleNetEff);
  const rOptTarget = computeOptimizerReturnTarget(profile, derivedRisk, riskFreeNet, maxFeasibleNetEff);
  const dMax = DURATION_SAFETY * derivedRisk.dTest / RATE_SHOCK_STEP;

  const historical = evalHistoricalDrawdown(weights);
  const bootstrap = runBlockBootstrap(
    portfolioReturnSeries(weights, context.episode),
    derivedRisk.dStop,
    { mode, paths: mode === "express" ? EXPRESS_PATHS : FULL_PATHS, horizonYears: profile.horizonYears },
  );
  const synthetic = runCalibratedStress(weights);
  const reverse = computeReverseStress(weights, muNet, context.sigma, derivedRisk.dStop);
  const riskBudget = computeEulerRiskBudget(weights, context.sigma, context.scenarios, DURATION_RECORD);

  const report = evaluateGates(buildGateInputs({
    weights,
    profile,
    derivedRisk,
    maxDurationYears: dMax,
    historicalWorstMdd: historical.worstMdd,
    bootstrapProbExceedStop: bootstrap.probExceedStop,
    bootstrapCvar95Mdd: bootstrap.cvar95Mdd,
    bootstrapWindowRu: context.episode.id === "live"
      ? `живое окно ${context.episode.observations} дней`
      : "окно 2022, TD-22",
    syntheticWorstLoss: synthetic.worstLoss,
    reverseStress: reverse,
    perturbedSigma: perturbedSigmaFrom(context.calmSigma),
    annualVols: volsFromSigma(context.calmSigma),
    muNet,
    riskBudget,
  }));
  return {
    report,
    options: buildOptimizers({
      rOptTarget,
      dMax,
      context,
      muNet,
      muEff,
      samples: mode === "full" ? BAND_SAMPLES_FULL : BAND_SAMPLES_EXPRESS,
      profile,
      derivedRisk,
    }),
    thresholds: {
      dCapacity: derivedRisk.dCapacity,
      dTolerance: profile.dTolerance,
      dTest: derivedRisk.dTest,
      feasibility: derivedRisk.feasibility,
    },
    bootstrapLabel: mode === "express"
      ? "Предварительный экспресс-расчёт: 1 000 траекторий (нажмите «Полный прогон»)"
      : "Полный прогон: 10 000 траекторий",
  };
}
