/**
 * @fileoverview Gates history context assembly (live window vs 2022 preset) for the
 * advisor pipeline (Batch 2 §2B.1 groundwork).
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import {
  ASSET_PARAMS,
  BOOTSTRAP_EPISODE_ID,
  CLASS_CORRELATIONS,
  HISTORICAL_EPISODES,
  type HistoricalEpisode,
} from "./portfolio-presets";
import { covarianceFromCorrelation } from "./portfolio-matrix";
import { computeCovarianceSet } from "./portfolio-stats";
import type { AssetClassId } from "./advisor-types";

export const STRESS_COVARIANCE_CONFIG = { parametricLift: 0.3, parametricVolMultiplier: 1.5 };
export const MIN_LIVE_DAYS = 60;

const VOLS = ASSET_ORDER.map((id) => ASSET_PARAMS[id].annualVol);
const CALM_SIGMA = covarianceFromCorrelation(CLASS_CORRELATIONS, VOLS);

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

export interface GatesContext {
  episode: HistoricalEpisode;
  scenarios: number[][];
  calmSigma: number[][];
  sigma: number[][];
}

export const PRESET_CONTEXT: GatesContext = {
  episode: PRESET_EPISODE,
  scenarios: PRESET_SCENARIOS,
  calmSigma: CALM_SIGMA,
  sigma: PRESET_SIGMA,
};

let liveCache: { asOfDate: string; observations: number; context: GatesContext } | null = null;

export function liveObservations(history?: GatesHistory | null): number {
  if (!history || history.source !== "sqlite") return 0;
  return Math.min(...ASSET_ORDER.map((id) => history.returns[id]?.length ?? 0));
}

/**
 * Live history when it has enough observations, otherwise the immutable 2022 episode.
 * G3 (evalHistoricalDrawdown) always stays on the 2008/2014/2022 reference episodes.
 */
export function contextFor(history?: GatesHistory | null): GatesContext {
  if (!history || history.source !== "sqlite") return PRESET_CONTEXT;
  const observations = liveObservations(history);
  if (observations < MIN_LIVE_DAYS) return PRESET_CONTEXT;
  if (liveCache?.asOfDate === history.asOfDate && liveCache.observations === observations) {
    return liveCache.context;
  }
  const scenarios = Array.from(
    { length: observations },
    (_, t) => ASSET_ORDER.map((id) => history.returns[id]?.[t] ?? 0),
  );
  const cov = computeCovarianceSet(scenarios, STRESS_COVARIANCE_CONFIG);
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
    calmSigma: cov.ledoitWolf,
    sigma: cov.stress,
  };
  liveCache = { asOfDate: history.asOfDate, observations, context };
  return context;
}
