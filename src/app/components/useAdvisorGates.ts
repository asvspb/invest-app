/**
 * @fileoverview Gates + optimizer candidates for the advisor tab (Iteration 1 §7).
 * Maps advisor inputs/allocation onto the canonical engine, recomputes on a 250 ms
 * debounce in express mode (1 000 bootstrap paths) and provides a full 10 000 run.
 *
 * // shortcut: TD-23 — у таба «Советник» нет поля годового изъятия: профиль считается
 * // с C_net = 0 и ожидаемой инфляцией 6 % → docs/tech-debt.md
 * // shortcut: TD-24 — гейты считаются синхронно в главном потоке: gatesBusy не успевает
 * // отрисоваться, полный прогон 10 000 блокирует UI → docs/tech-debt.md
 */

import { onUnmounted, ref, watch, type Ref } from "vue";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import type { AdvisorInputs, Allocation, AssetClassId } from "@shared/advisor-types";
import { deriveRiskProfile } from "@shared/portfolio-profile";
import {
  ASSET_PARAMS,
  BOOTSTRAP_EPISODE_ID,
  CLASS_CORRELATIONS,
  HISTORICAL_EPISODES,
  WEIGHT_BOUNDS,
  boundsVectors,
} from "@shared/portfolio-presets";
import { correlationFromCovariance, covarianceFromCorrelation, dot } from "@shared/portfolio-matrix";
import { computeCovarianceSet, computeEulerRiskBudget } from "@shared/portfolio-stats";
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
} from "@shared/portfolio-stress";
import {
  computeBootstrapWeightBands,
  solveErc,
  solveHrp,
  solveMinCvar,
} from "@shared/portfolio-optimizer";
import type {
  CanonicalStressReport,
  OptimizerResult,
  RiskProfileInput,
  Weights,
} from "@shared/portfolio-types";

const DEBOUNCE_MS = 250;
const ADVISOR_INFLATION = 0.06;
const ADVISOR_TAX = 0.13;
const ADVISOR_FEE_DRAG = 0.003;
const MDD_Z = 2.5;
const RATE_SHOCK_STEP = 0.03;
const DURATION_SAFETY = 0.6;
const BAND_SAMPLES = 24;
const MAX_CORRELATION = 0.95;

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
const COVARIANCE_SET = computeCovarianceSet(SCENARIOS, {
  parametricLift: 0.3,
  parametricVolMultiplier: 1.5,
});
const STRESS_SIGMA = COVARIANCE_SET.stress;

const weightsOf = (allocation: Allocation): Weights => {
  const weights = {} as Weights;
  for (const id of ASSET_ORDER) weights[id] = (allocation[id] ?? 0) / 100;
  return weights;
};

const vector = (weights: Weights): number[] => ASSET_ORDER.map((id) => weights[id] ?? 0);

function toAllocation(weights: Weights): Allocation {
  const exact = ASSET_ORDER.map((id) => ({ id, value: (weights[id] ?? 0) * 100 }));
  const result = {} as Allocation;
  let assigned = 0;
  const remainders: { id: AssetClassId; fraction: number }[] = [];
  for (const item of exact) {
    const floor = Math.floor(item.value);
    result[item.id] = floor;
    assigned += floor;
    remainders.push({ id: item.id, fraction: item.value - floor });
  }
  remainders.sort((a, b) => b.fraction - a.fraction);
  for (let i = 0; i < 100 - assigned; i += 1) {
    const target = remainders[i % remainders.length];
    if (target) result[target.id] = (result[target.id] ?? 0) + 1;
  }
  return result;
}

function buildProfile(input: AdvisorInputs): RiskProfileInput {
  return {
    capitalRub: input.capitalRub,
    externalCushionRub: 0,
    horizonYears: input.horizonYears,
    annualNetWithdrawalRub: 0,
    preserveMode: "real",
    expectedInflation: ADVISOR_INFLATION,
    effectiveTaxRate: ADVISOR_TAX,
    feeDrag: ADVISOR_FEE_DRAG,
    dTolerance: Math.abs(input.stopPercent) / 100,
    dBuffer: 0.02,
    asOfDate: new Date().toISOString().slice(0, 10),
    maxDurationYears: 4,
    maxFxShare: 0.3,
    maxSingleFactorCvarShare: 0.45,
    maxEquityCvarShare: 0.35,
  };
}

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
const SE = VOLS.map((vol) => vol / Math.sqrt(252));

function perturbedWorstLoss(weights: Weights): number {
  const w = vector(weights);
  const lowered = MU.map((value, i) => value - (SE[i] ?? 0));
  const mean = dot(w, lowered);
  const sd = Math.sqrt(Math.max(0, dot(w, PERTURBED_SIGMA.map((row) => dot(row, w)))));
  const parametricLoss = Math.max(0, -(mean - MDD_Z * sd));
  const synthetic = runCalibratedStress(weights).worstLoss;
  return Math.max(parametricLoss, synthetic);
}

function buildOptimizers(rReqNetNom: number, dMax: number): OptimizerResult[] {
  const bounds = boundsVectors();
  const cvar = solveMinCvar(SCENARIOS, MU, rReqNetNom, DURATIONS, dMax, bounds);
  const erc = solveErc(STRESS_SIGMA, undefined, bounds);
  const hrp = solveHrp(STRESS_SIGMA);
  const ercBands = computeBootstrapWeightBands("ERC", SCENARIOS, BOOTSTRAP_SEED, BAND_SAMPLES);
  const hrpBands = computeBootstrapWeightBands("HRP", SCENARIOS, BOOTSTRAP_SEED, BAND_SAMPLES);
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
  return [
    option("ERC", erc, ercBands.bandLow, ercBands.bandHigh),
    option("HRP", hrp, hrpBands.bandLow, hrpBands.bandHigh),
    option("CVAR", cvar.weights, cvar.weights, cvar.weights, cvar.feasible, cvar.violations),
  ];
}

export interface AdvisorGateState {
  canonicalReport: Ref<CanonicalStressReport | null>;
  optimizerOptions: Ref<OptimizerResult[]>;
  gatesBusy: Ref<boolean>;
  bootstrapLabel: Ref<string>;
  riskThresholds: Ref<{ dCapacity: number; dTolerance: number; dTest: number } | null>;
  applyOptimizerWeights: (method: "ERC" | "HRP" | "CVAR") => void;
  runFullGates: () => void;
}

export function useAdvisorGates(
  inputs: Ref<AdvisorInputs | null>,
  allocation: Ref<Allocation>,
): AdvisorGateState {
  const canonicalReport = ref<CanonicalStressReport | null>(null);
  const optimizerOptions = ref<OptimizerResult[]>([]);
  const gatesBusy = ref(false);
  const bootstrapLabel = ref("");
  const riskThresholds = ref<{ dCapacity: number; dTolerance: number; dTest: number } | null>(null);
  let timer: ReturnType<typeof setTimeout> | null = null;

  function compute(mode: "express" | "full"): void {
    const input = inputs.value;
    if (!input) {
      canonicalReport.value = null;
      optimizerOptions.value = [];
      riskThresholds.value = null;
      return;
    }
    gatesBusy.value = true;
    const profile = buildProfile(input);
    const riskFreeNet = (input.keyRatePercent / 100) * (1 - ADVISOR_TAX);
    const derivedRisk = deriveRiskProfile(profile, riskFreeNet, MAX_MU_NET);
    const dStop = derivedRisk.dStop;
    const dTest = derivedRisk.dTest;
    riskThresholds.value = { dCapacity: derivedRisk.dCapacity, dTolerance: profile.dTolerance, dTest };
    const dMax = DURATION_SAFETY * dTest / RATE_SHOCK_STEP;
    const weights = weightsOf(allocation.value);

    const historical = evalHistoricalDrawdown(weights);
    const bootstrap = runBlockBootstrap(
      portfolioReturnSeries(weights, EPISODE),
      dStop,
      { mode, paths: mode === "express" ? EXPRESS_PATHS : FULL_PATHS, horizonYears: input.horizonYears },
    );
    const synthetic = runCalibratedStress(weights);
    const reverse = computeReverseStress(weights, MU, STRESS_SIGMA, dStop);
    const riskBudget = computeEulerRiskBudget(weights, STRESS_SIGMA, SCENARIOS, DURATION_RECORD);

    canonicalReport.value = evaluateGates({
      weights,
      bounds: WEIGHT_BOUNDS,
      portfolioDuration: riskBudget.portfolioDuration,
      maxDurationYears: dMax,
      fxShare: weights.replacement_bonds,
      maxFxShare: profile.maxFxShare,
      maxFactorCvarShare: riskBudget.maxFactorCvarShare,
      maxSingleFactorCvarShare: profile.maxSingleFactorCvarShare,
      equityCvarShare: riskBudget.equityCvarShare,
      maxEquityCvarShare: profile.maxEquityCvarShare,
      expectedNetReturn: ASSET_ORDER.reduce((sum, id) => sum + (weights[id] ?? 0) * ASSET_PARAMS[id].muNet, 0),
      rReqNetNom: derivedRisk.rReqNetNom,
      dStop,
      dTest,
      historicalWorstMdd: historical.worstMdd,
      bootstrapProbExceedStop: bootstrap.probExceedStop,
      bootstrapCvar95Mdd: bootstrap.cvar95Mdd,
      syntheticWorstLoss: synthetic.worstLoss,
      reverseStress: reverse,
      perturbedWorstLoss: perturbedWorstLoss(weights),
      riskBudget,
    });
    optimizerOptions.value = buildOptimizers(derivedRisk.rReqNetNom, dMax);
    bootstrapLabel.value = mode === "express"
      ? "Предварительный экспресс-расчёт: 1 000 траекторий (нажмите «Полный прогон»)"
      : "Полный прогон: 10 000 траекторий";
    gatesBusy.value = false;
  }

  function schedule(): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => compute("express"), DEBOUNCE_MS);
  }

  watch([inputs, allocation], schedule, { deep: true, immediate: true });
  onUnmounted(() => {
    if (timer) clearTimeout(timer);
  });

  function applyOptimizerWeights(method: "ERC" | "HRP" | "CVAR"): void {
    const option = optimizerOptions.value.find((item) => item.method === method);
    if (option) allocation.value = toAllocation(option.weights);
  }

  function runFullGates(): void {
    if (timer) clearTimeout(timer);
    compute("full");
  }

  return {
    canonicalReport,
    optimizerOptions,
    gatesBusy,
    bootstrapLabel,
    riskThresholds,
    applyOptimizerWeights,
    runFullGates,
  };
}
