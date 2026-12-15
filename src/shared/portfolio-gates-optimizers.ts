/**
 * @fileoverview Gate evaluation + optimizer candidates for the advisor pipeline
 * (Batch 2 §2B: split windows, solverFeasible/allGatesPassed, 3-axis report).
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import { boundsVectors, marketDurationVector } from "./portfolio-presets";
import { computeCovarianceSet, computeEulerRiskBudget } from "./portfolio-stats";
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
  pinnedShare,
  solveErc,
  solveHrp,
  solveMinCvar,
} from "./portfolio-optimizer";
import { buildGateInputs, perturbedSigmaFrom, volsFromSigma } from "./portfolio-gate-inputs";
import { STRESS_COVARIANCE_CONFIG, type GatesContext } from "./portfolio-gates-context";
import type { AssetClassId } from "./advisor-types";
import type {
  CanonicalStressReport,
  GateStatus,
  OptimizerResult,
  RiskProfileDerived,
  RiskProfileInput,
  Weights,
} from "./portfolio-types";

export const RATE_SHOCK_STEP = 0.03;
export const DURATION_SAFETY = 0.6;
const CORNERED_SHARE = 0.5;

export const DURATIONS = marketDurationVector();
const DURATION_RECORD = Object.fromEntries(
  ASSET_ORDER.map((id, i) => [id, DURATIONS[i] ?? 0]),
) as Record<AssetClassId, number>;

import type { MuByClass } from "./portfolio-mu";

export interface GateEvalInputs {
  profile: RiskProfileInput;
  context: GatesContext;
  muNet: number[];
  derivedRisk: RiskProfileDerived;
  dMax: number;
  mode: "express" | "full";
  validationWindowMode?: "split_holdout" | "in_sample";
  optimizationWindowLabelRu?: string;
  validationWindowLabelRu?: string;
  dataAxisStatus?: GateStatus;
  /** TD-41: μ model + key rate for the accurate 363-ФЗ G2. */
  taxContext?: { mu: MuByClass; keyRatePercent: number };
}

/** Full G1–G8 report for one candidate weight vector. */
export function evaluatePortfolioGates(
  weights: Weights,
  deps: GateEvalInputs,
): CanonicalStressReport {
  const { profile, context, muNet, derivedRisk, dMax, mode } = deps;
  const historical = evalHistoricalDrawdown(weights);
  const bootstrap = runBlockBootstrap(
    portfolioReturnSeries(weights, context.episode),
    derivedRisk.dStop,
    { mode, paths: mode === "express" ? EXPRESS_PATHS : FULL_PATHS, horizonYears: profile.horizonYears },
  );
  const synthetic = runCalibratedStress(weights);
  const reverse = computeReverseStress(weights, muNet, context.sigma, derivedRisk.dStop);
  const riskBudget = computeEulerRiskBudget(
    weights, context.sigma, context.scenarios, DURATION_RECORD,
  );
  return evaluateGates(buildGateInputs({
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
    ...(deps.taxContext ? { taxContext: deps.taxContext } : {}),
    ...(deps.validationWindowMode ? { validationWindowMode: deps.validationWindowMode } : {}),
    ...(deps.optimizationWindowLabelRu ? { optimizationWindowLabelRu: deps.optimizationWindowLabelRu } : {}),
    ...(deps.validationWindowLabelRu ? { validationWindowLabelRu: deps.validationWindowLabelRu } : {}),
    ...(deps.dataAxisStatus ? { dataAxisStatus: deps.dataAxisStatus } : {}),
  }));
}

function allModelGatesPassed(report: CanonicalStressReport): boolean {
  return report.gates
    .filter((gate) => gate.id !== "G8")
    .every((gate) => gate.status === "PASS");
}

const vector = (weights: Weights): number[] => ASSET_ORDER.map((id) => weights[id] ?? 0);

export interface OptimizerArgs extends GateEvalInputs {
  rOptTarget: number;
  muEff: number[];
  samples: number;
}

/** ERC / HRP / Min-CVaR candidates with solver vs all-gates verdicts. */
export function buildOptimizers(args: OptimizerArgs): OptimizerResult[] {
  const { rOptTarget, dMax, context, muNet, muEff, samples, profile, derivedRisk } = args;
  const bounds = boundsVectors();
  const sigma = context.optSigma;
  const bandOptions = {
    seed: BOOTSTRAP_SEED,
    samples,
    bounds,
    sigma,
    covarianceOf: (rows: number[][]) => computeCovarianceSet(rows, STRESS_COVARIANCE_CONFIG).stress,
  };
  const cvar = solveMinCvar(context.optScenarios, muEff, rOptTarget, DURATIONS, dMax, bounds, {
    maxFxShare: profile.maxFxShare,
    almFloor: derivedRisk.almLiquidityFloor,
    stressLossRows: buildStressLossRows(),
    stressDTest: derivedRisk.dTest,
  });
  const erc = solveErc(sigma, undefined, bounds);
  const hrp = solveHrp(sigma, bounds);
  const ercBands = computeBootstrapWeightBands("ERC", context.optScenarios, bandOptions);
  const hrpBands = computeBootstrapWeightBands("HRP", context.optScenarios, bandOptions);
  const gatesDeps: GateEvalInputs = {
    profile, context, muNet, derivedRisk, dMax, mode: args.mode,
  };
  const option = (
    method: "ERC" | "HRP" | "CVAR",
    candidate: Weights,
    low: Weights,
    high: Weights,
    solverFeasible: boolean,
    violations: string[],
    extra: Pick<OptimizerResult, "lpGap" | "targetReturnUsed"> = {},
  ): OptimizerResult => {
    const pinned = pinnedShare(vector(candidate), bounds);
    const roleNoteRu = method === "CVAR"
      ? `цель μ_net ≥ ${(((extra.targetReturnUsed ?? rOptTarget) * 100)).toFixed(2)} %`
      : "риск-паритет (без цели доходности)";
    const candidateReport = evaluatePortfolioGates(candidate, gatesDeps);
    return {
      method,
      weights: candidate,
      bandLow: low,
      bandHigh: high,
      expectedNetReturn: ASSET_ORDER.reduce(
        // μ_eff (net of feeDrag) — та же шкала, что G2 и Min-CVaR.
        (sum, id, i) => sum + (candidate[id] ?? 0) * (muEff[i] ?? 0), 0,
      ),
      worstStressLoss: runCalibratedStress(candidate).worstLoss,
      feasible: solverFeasible && violations.length === 0,
      solverFeasible,
      allGatesPassed: allModelGatesPassed(candidateReport),
      roleNoteRu,
      violations,
      pinnedShare: pinned,
      cornered: pinned > CORNERED_SHARE,
      ...extra,
    };
  };
  const ercViolations = boundViolations(vector(erc), bounds);
  const hrpViolations = boundViolations(vector(hrp), bounds);
  return [
    option("ERC", erc, ercBands.bandLow, ercBands.bandHigh,
      ercViolations.length === 0, ercViolations),
    option("HRP", hrp, hrpBands.bandLow, hrpBands.bandHigh,
      hrpViolations.length === 0, hrpViolations),
    option("CVAR", cvar.weights, cvar.weights, cvar.weights,
      cvar.solverFeasible, cvar.violations, {
        lpGap: cvar.lpGap, targetReturnUsed: cvar.targetReturnUsed,
      }),
  ];
}
