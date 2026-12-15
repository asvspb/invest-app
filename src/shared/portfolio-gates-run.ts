/**
 * @fileoverview Pure gates pipeline for the advisor tab (Iteration 1 §7, Batch 2 §2A/2B).
 * Runs the canonical stress, bootstrap, reverse stress and optimizers; returns the gate
 * report, candidate weights and thresholds. No Vue, DOM, network or Worker APIs.
 */

import { boundsVectors } from "./portfolio-presets";
import {
  DEFAULT_MU_INPUTS,
  buildExpectedReturns,
  isMuSnapshotStale,
  muInputsFor,
  muNetVector,
  riskFreeForwardNet,
} from "./portfolio-mu";
import { computeOptimizerReturnTarget, deriveRiskProfile } from "./portfolio-profile";
import { effectiveMuVectorForProfile } from "./portfolio-tax-bridge";
import {
  contextFor,
  liveObservations,
  MIN_LIVE_DAYS,
  type GatesContext,
  type GatesHistory,
} from "./portfolio-gates-context";
import {
  DURATION_SAFETY,
  RATE_SHOCK_STEP,
  buildOptimizers,
  evaluatePortfolioGates,
  type GateEvalInputs,
} from "./portfolio-gates-optimizers";
import { maxOverCappedSimplex } from "./portfolio-optimizer";
import type { AdvisorReinvestConfig } from "./advisor-types";
import type {
  CanonicalStressReport,
  Feasibility,
  GateStatus,
  OptimizerResult,
  RiskProfileInput,
  Weights,
} from "./portfolio-types";

export type { GatesHistory } from "./portfolio-gates-context";
export { DURATION_SAFETY, DURATIONS, RATE_SHOCK_STEP } from "./portfolio-gates-optimizers";

export interface GatesRunRequest {
  mode: "express" | "full";
  weights: Weights;
  profile: RiskProfileInput;
  keyRatePercent: number;
  /** Live history matrix; null/absent falls back to the 2022 preset episode. */
  history?: GatesHistory | null;
  reinvest?: AdvisorReinvestConfig;
  /** Defaults true for live history ≥ 500 days; false forces a single in-sample window. */
  splitValidationWindow?: boolean;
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

const EXPRESS_LABEL = "Предварительный экспресс-расчёт: 1 000 траекторий (нажмите «Полный прогон»)";
const FULL_LABEL = "Полный прогон: 10 000 траекторий";

function dataAxisFor(history?: GatesHistory | null): GateStatus {
  const live = history?.source === "sqlite"
    && !history.stale
    && liveObservations(history) >= MIN_LIVE_DAYS;
  return live && !isMuSnapshotStale(DEFAULT_MU_INPUTS.asOfDate) ? "PASS" : "UNVERIFIED";
}

function contextLabels(context: GatesContext, dataAxisStatus: GateStatus) {
  return {
    validationWindowMode: context.validationWindowMode,
    optimizationWindowLabelRu: context.optimizationWindowLabelRu,
    validationWindowLabelRu: context.validationWindowLabelRu,
    dataAxisStatus,
  };
}

/** Canonical gates pipeline; the only entry point used by the Worker and the fallback. */
export function runGates(request: GatesRunRequest): GatesRunResult {
  const { weights, profile, mode, keyRatePercent } = request;
  const context = contextFor(request.history, {
    splitValidationWindow: request.splitValidationWindow,
  });
  const muInputs = muInputsFor({
    horizonYears: profile.horizonYears,
    piRub: profile.expectedInflation,
    keyRatePercent,
    reinvest: request.reinvest,
  });
  const mu = buildExpectedReturns(muInputs);
  const muNet = muNetVector(mu);
  // TD-41: эффективная μ после 363-ФЗ (прогрессия/ИИС-3/льгота вкладов) + feeDrag.
  const muEff = effectiveMuVectorForProfile(profile, mu, keyRatePercent);
  const riskFreeNet = riskFreeForwardNet(muInputs);
  const maxFeasibleNetEff = maxOverCappedSimplex(muEff, boundsVectors());
  const derivedRisk = deriveRiskProfile(profile, riskFreeNet, maxFeasibleNetEff);
  const rOptTarget = computeOptimizerReturnTarget(
    profile, derivedRisk, riskFreeNet, maxFeasibleNetEff,
  );
  const dMax = DURATION_SAFETY * derivedRisk.dTest / RATE_SHOCK_STEP;
  const deps: GateEvalInputs = {
    profile,
    context,
    muNet,
    derivedRisk,
    dMax,
    mode,
    taxContext: { mu, keyRatePercent },
    ...contextLabels(context, dataAxisFor(request.history)),
  };
  return {
    report: evaluatePortfolioGates(weights, deps),
    options: buildOptimizers({
      ...deps,
      rOptTarget,
      muEff,
      samples: mode === "full" ? 200 : 24,
    }),
    thresholds: {
      dCapacity: derivedRisk.dCapacity,
      dTolerance: profile.dTolerance,
      dTest: derivedRisk.dTest,
      feasibility: derivedRisk.feasibility,
    },
    bootstrapLabel: mode === "express" ? EXPRESS_LABEL : FULL_LABEL,
  };
}
