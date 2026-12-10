/**
 * @fileoverview Pure gates pipeline for the advisor tab (Iteration 1 §7, Iteration 2 §4).
 * Runs the canonical stress, bootstrap, reverse stress and optimizers; returns the gate
 * report, candidate weights and thresholds. No Vue, DOM, network or Worker APIs.
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import {
  ASSET_PARAMS,
  BOOTSTRAP_EPISODE_ID,
  HISTORICAL_EPISODES,
  boundsVectors,
  type HistoricalEpisode,
} from "./portfolio-presets";
import { buildExpectedReturns, muInputsFor, muNetVector, riskFreeForwardNet } from "./portfolio-mu";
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
  maxOverCappedSimplex,
  pinnedShare,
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

const RATE_SHOCK_STEP = 0.03;
const DURATION_SAFETY = 0.6;
const BAND_SAMPLES_EXPRESS = 24;
/** §7.4: 200 ресэмплов только в полном прогоне — ERC/HRP дёшевы, CVaR с ними не гоняем. */
const BAND_SAMPLES_FULL = 200;
/** §7.4: доля классов на границах, после которой решение считается угловым. */
const CORNERED_SHARE = 0.5;
const CORR_SHOCK = 0.2;
const MAX_CORRELATION = 0.95;
const STRESS_COVARIANCE_CONFIG = { parametricLift: 0.3, parametricVolMultiplier: 1.5 };

const DURATIONS = ASSET_ORDER.map((id) => ASSET_PARAMS[id].durationYears);
const DURATION_RECORD = Object.fromEntries(
  ASSET_ORDER.map((id) => [id, ASSET_PARAMS[id].durationYears]),
) as Record<AssetClassId, number>;
const MIN_LIVE_DAYS = 60;

const PRESET_EPISODE = HISTORICAL_EPISODES.find((item) => item.id === BOOTSTRAP_EPISODE_ID)
  ?? HISTORICAL_EPISODES[0]!;
const PRESET_SCENARIOS = Array.from(
  { length: PRESET_EPISODE.observations },
  (_, t) => ASSET_ORDER.map((id) => PRESET_EPISODE.returns[id]?.[t] ?? 0),
);
const PRESET_SIGMA = computeCovarianceSet(PRESET_SCENARIOS, STRESS_COVARIANCE_CONFIG).stress;

/** Live daily window from /api/portfolio/history-matrix (TD-22). */
export interface GatesHistory {
  returns: Record<AssetClassId, number[]>;
  dates: string[];
  asOfDate: string;
  source: "sqlite" | "snapshot_fallback";
  stale: boolean;
}

interface GatesContext {
  episode: HistoricalEpisode;
  scenarios: number[][];
  sigma: number[][];
}

const PRESET_CONTEXT: GatesContext = {
  episode: PRESET_EPISODE,
  scenarios: PRESET_SCENARIOS,
  sigma: PRESET_SIGMA,
};

let liveCache: { asOfDate: string; observations: number; context: GatesContext } | null = null;

/**
 * Live history when it has enough observations, otherwise the immutable 2022 episode.
 * G3 (evalHistoricalDrawdown) always stays on the 2008/2014/2022 reference episodes.
 */
function contextFor(history?: GatesHistory | null): GatesContext {
  if (!history || history.source !== "sqlite") return PRESET_CONTEXT;
  const observations = Math.min(...ASSET_ORDER.map((id) => history.returns[id]?.length ?? 0));
  if (observations < MIN_LIVE_DAYS) return PRESET_CONTEXT;
  if (liveCache?.asOfDate === history.asOfDate && liveCache.observations === observations) {
    return liveCache.context;
  }
  const scenarios = Array.from(
    { length: observations },
    (_, t) => ASSET_ORDER.map((id) => history.returns[id]?.[t] ?? 0),
  );
  const context: GatesContext = {
    episode: {
      id: "live",
      labelRu: "Живая дневная история",
      startDate: history.dates[0] ?? "",
      endDate: history.asOfDate,
      aggregation: "daily",
      observations,
      proxyTickersRu: "",
      sourceRu: "MOEX ISS / ЦБ (history-matrix)",
      snapshotDate: history.asOfDate,
      returns: history.returns,
    },
    scenarios,
    sigma: computeCovarianceSet(scenarios, STRESS_COVARIANCE_CONFIG).stress,
  };
  liveCache = { asOfDate: history.asOfDate, observations, context };
  return context;
}

function volsFromSigma(sigma: readonly (readonly number[])[]): number[] {
  return sigma.map((row, i) => Math.sqrt(Math.max(0, row[i] ?? 0)));
}

function perturbedSigmaFrom(sigma: readonly (readonly number[])[]): number[][] {
  const vols = volsFromSigma(sigma);
  const correlations = correlationFromCovariance(sigma as number[][]).map((row) => [...row]);
  for (let i = 0; i < correlations.length; i += 1) {
    correlations[i]![i] = 1;
    for (let j = i + 1; j < correlations.length; j += 1) {
      const lifted = Math.min(MAX_CORRELATION, (correlations[i]?.[j] ?? 0) + CORR_SHOCK);
      correlations[i]![j] = lifted;
      correlations[j]![i] = lifted;
    }
  }
  return covarianceFromCorrelation(correlations, vols);
}

export interface GatesRunRequest {
  mode: "express" | "full";
  weights: Weights;
  profile: RiskProfileInput;
  keyRatePercent: number;
  /** Live history matrix; null/absent falls back to the 2022 preset episode. */
  history?: GatesHistory | null;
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

function buildOptimizers(
  rReqNetNom: number,
  dMax: number,
  context: GatesContext,
  muNet: number[],
  samples: number,
): OptimizerResult[] {
  const bounds = boundsVectors();
  const sigma = context.sigma;
  const bandOptions = {
    seed: BOOTSTRAP_SEED,
    samples,
    bounds,
    sigma,
    covarianceOf: (rows: number[][]) => computeCovarianceSet(rows, STRESS_COVARIANCE_CONFIG).stress,
  };
  const cvar = solveMinCvar(context.scenarios, muNet, rReqNetNom, DURATIONS, dMax, bounds);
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
    };
  };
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
  const context = contextFor(request.history);
  const muInputs = muInputsFor({
    horizonYears: profile.horizonYears,
    piRub: profile.expectedInflation,
    keyRatePercent,
  });
  const muNet = muNetVector(buildExpectedReturns(muInputs));
  const riskFreeNet = riskFreeForwardNet(muInputs);
  const maxFeasibleNet = maxOverCappedSimplex(muNet, boundsVectors());
  const derivedRisk = deriveRiskProfile(profile, riskFreeNet, maxFeasibleNet);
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
    perturbedSigma: perturbedSigmaFrom(context.sigma),
    annualVols: volsFromSigma(context.sigma),
    muNet,
    riskBudget,
  }));
  return {
    report,
    options: buildOptimizers(
      derivedRisk.rReqNetNom,
      dMax,
      context,
      muNet,
      mode === "full" ? BAND_SAMPLES_FULL : BAND_SAMPLES_EXPRESS,
    ),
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
