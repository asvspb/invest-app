/**
 * @fileoverview Gates history context assembly (live window vs 2022 preset) with
 * optimization/validation holdout split (Batch 2 §2B.1).
 */

import { ASSET_ORDER } from "./advisor-order";
import { ASSET_PARAMS, BOOTSTRAP_EPISODE_ID, CLASS_CORRELATIONS, HISTORICAL_EPISODES, type HistoricalEpisode } from "./portfolio-presets";
import { covarianceFromCorrelation } from "./portfolio-matrix";
import { computeCovarianceSet } from "./portfolio-stats";
import type { AssetClassId } from "./advisor-types";

export const STRESS_COVARIANCE_CONFIG = { parametricLift: 0.3, parametricVolMultiplier: 1.5 };
export const MIN_LIVE_DAYS = 250;
const SPLIT_MIN_DAYS = 500;
const SPLIT_RATIO = 0.6;
const MIN_VALIDATION_DAYS = 252;

const VOLS = ASSET_ORDER.map((id) => ASSET_PARAMS[id].annualVol);
const CALM_SIGMA = covarianceFromCorrelation(CLASS_CORRELATIONS, VOLS);
const PRESET_EPISODE = HISTORICAL_EPISODES.find((item) => item.id === BOOTSTRAP_EPISODE_ID)
  ?? HISTORICAL_EPISODES[0]!;
const PRESET_SCENARIOS = Array.from(
  { length: PRESET_EPISODE.observations },
  (_, t) => ASSET_ORDER.map((id) => PRESET_EPISODE.returns[id]?.[t] ?? 0),
);
const PRESET_SIGMA = computeCovarianceSet(PRESET_SCENARIOS, STRESS_COVARIANCE_CONFIG).stress;

export interface GatesHistory {
  returns: Record<AssetClassId, number[]>;
  dates: string[];
  asOfDate: string;
  source: "sqlite" | "snapshot_fallback";
  stale: boolean;
}

export type ValidationWindowMode = "split_holdout" | "in_sample";

export interface GatesContext {
  episode: HistoricalEpisode;
  scenarios: number[][];
  calmSigma: number[][];
  sigma: number[][];
  optScenarios: number[][];
  optSigma: number[][];
  validationWindowMode: ValidationWindowMode;
  optimizationWindowLabelRu: string;
  validationWindowLabelRu: string;
}

const presetLabel = `${PRESET_EPISODE.startDate}…${PRESET_EPISODE.endDate} (${PRESET_EPISODE.id}, ${PRESET_EPISODE.observations} дн.)`;

export const PRESET_CONTEXT: GatesContext = {
  episode: PRESET_EPISODE, scenarios: PRESET_SCENARIOS, calmSigma: CALM_SIGMA, sigma: PRESET_SIGMA,
  optScenarios: PRESET_SCENARIOS, optSigma: PRESET_SIGMA, validationWindowMode: "in_sample",
  optimizationWindowLabelRu: presetLabel, validationWindowLabelRu: presetLabel,
};

let liveCache: {
  asOfDate: string; observations: number; split: boolean; fingerprint: number; context: GatesContext;
} | null = null;

export function liveObservations(history?: GatesHistory | null): number {
  if (!history || history.source !== "sqlite") return 0;
  return Math.min(...ASSET_ORDER.map((id) => history.returns[id]?.length ?? 0));
}

function returnsFingerprint(history: GatesHistory): number {
  // Вес по позиции: симметричные сдвиги значений не сокращаются.
  let sum = 0;
  for (const id of ASSET_ORDER) {
    (history.returns[id] ?? []).forEach((value, index) => { sum += (index + 1) * value; });
  }
  return Math.round(sum * 1e9);
}

function sliceEpisode(history: GatesHistory, from: number, to: number, observations: number): HistoricalEpisode {
  const returns = {} as Record<AssetClassId, number[]>;
  for (const id of ASSET_ORDER) returns[id] = (history.returns[id] ?? []).slice(from, to);
  const start = history.dates[from] ?? history.dates[0] ?? history.asOfDate;
  const end = history.dates[to - 1] ?? (to >= observations ? history.asOfDate : start);
  return {
    id: "live", labelRu: "Живая дневная история", startDate: start, endDate: end,
    aggregation: "daily", observations: to - from, proxyTickersRu: "",
    sourceRu: "MOEX ISS / ЦБ (history-matrix)", snapshotDate: history.asOfDate, returns,
  };
}

/** Context builder with optional holdout split; split defaults on for ≥500 live days. */
export function contextFor(
  history?: GatesHistory | null,
  options: { splitValidationWindow?: boolean } = {},
): GatesContext {
  if (!history || history.source !== "sqlite") return PRESET_CONTEXT;
  const observations = liveObservations(history);
  if (observations < MIN_LIVE_DAYS) return PRESET_CONTEXT;
  const split = options.splitValidationWindow !== false && observations >= SPLIT_MIN_DAYS;
  const fingerprint = returnsFingerprint(history);
  if (liveCache?.asOfDate === history.asOfDate && liveCache.observations === observations
    && liveCache.split === split && liveCache.fingerprint === fingerprint) return liveCache.context;
  const scenarios = Array.from(
    { length: observations },
    (_, t) => ASSET_ORDER.map((id) => history.returns[id]?.[t] ?? 0),
  );
  let context: GatesContext;
  if (!split) {
    const cov = computeCovarianceSet(scenarios, STRESS_COVARIANCE_CONFIG);
    const episode = sliceEpisode(history, 0, observations, observations);
    const label = `${episode.startDate}…${episode.endDate} (${observations} дн.)`;
    context = {
      episode, scenarios, calmSigma: cov.ledoitWolf, sigma: cov.stress,
      optScenarios: scenarios, optSigma: cov.stress, validationWindowMode: "in_sample",
      optimizationWindowLabelRu: label, validationWindowLabelRu: label,
    };
  } else {
    const splitIdx = Math.min(Math.floor(observations * SPLIT_RATIO), observations - MIN_VALIDATION_DAYS);
    const optScenarios = scenarios.slice(0, splitIdx);
    const valScenarios = scenarios.slice(splitIdx);
    const optCov = computeCovarianceSet(optScenarios, STRESS_COVARIANCE_CONFIG);
    const valCov = computeCovarianceSet(valScenarios, STRESS_COVARIANCE_CONFIG);
    const optEpisode = sliceEpisode(history, 0, splitIdx, observations);
    const valEpisode = sliceEpisode(history, splitIdx, observations, observations);
    context = {
      episode: valEpisode, scenarios: valScenarios,
      calmSigma: valCov.ledoitWolf, sigma: valCov.stress,
      optScenarios, optSigma: optCov.stress, validationWindowMode: "split_holdout",
      optimizationWindowLabelRu: `${optEpisode.startDate}…${optEpisode.endDate} (${splitIdx} дн.)`,
      validationWindowLabelRu: `${valEpisode.startDate}…${valEpisode.endDate} (${valEpisode.observations} дн.)`,
    };
  }
  liveCache = { asOfDate: history.asOfDate, observations, split, fingerprint, context };
  return context;
}
