/**
 * @fileoverview Four-contour stress engine (methodology §5). Pure functions,
 * deterministic, no DOM. All losses use the non-negative convention.
 * The G1–G8 collector lives in portfolio-gates.ts and is re-exported here.
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import type { AssetClassId } from "./advisor-types";
import { dot, matVec, type Matrix } from "./portfolio-matrix";
import {
  ASSET_PARAMS,
  HISTORICAL_EPISODES,
  MARKET_INDICES,
  PROXY_DISCOUNTS,
  SHOCK_SCENARIOS,
  extractMarketSigma,
  type AssetClassParams,
  type HistoricalEpisode,
  type ShockScenario,
} from "./portfolio-presets";
import type { ReverseStressResult, Weights } from "./portfolio-types";

export { evaluateGates, GATE_DISCLAIMER_RU, type GateInputs } from "./portfolio-gates";

export const BOOTSTRAP_SEED = 20261202;
export const AVG_BLOCK_LEN = 21;
export const EXPRESS_PATHS = 1_000;
export const FULL_PATHS = 10_000;
export const DEFAULT_PATHS = 2_000;
const MDD_ALPHA = 0.05;
const ZERO_VARIANCE = 1e-18;

/** Deterministic PRNG — no Math.random() anywhere in the engine. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function weightsToVector(weights: Weights): number[] {
  return ASSET_ORDER.map((id) => weights[id] ?? 0);
}

/** Contour 1 input: daily/weekly portfolio return series with a one-off proxy haircut. */
export function portfolioReturnSeries(
  weights: Weights,
  episode: HistoricalEpisode,
  proxyDiscount = 0,
): Float64Array {
  const w = weightsToVector(weights);
  const fx = ASSET_ORDER.indexOf("replacement_bonds");
  const n = episode.observations;
  const out = new Float64Array(n);
  for (let t = 0; t < n; t += 1) {
    let r = 0;
    for (let i = 0; i < w.length; i += 1) {
      r += (w[i] ?? 0) * (episode.returns[ASSET_ORDER[i]!]?.[t] ?? 0);
    }
    out[t] = r;
  }
  const fxWeight = w[fx] ?? 0;
  if (proxyDiscount > 0 && fxWeight > 0 && n > 0) {
    let nav = 1;
    let peak = 1;
    let runPeakIdx = -1;
    let worstDd = 0;
    let worstPeakIdx = -1;
    for (let t = 0; t < n; t += 1) {
      nav *= 1 + (out[t] ?? 0);
      if (nav > peak) {
        peak = nav;
        runPeakIdx = t;
      }
      const dd = peak > 0 ? (peak - nav) / peak : 0;
      if (dd > worstDd) {
        worstDd = dd;
        worstPeakIdx = runPeakIdx;
      }
    }
    const hitIdx = worstDd === 0 ? n - 1 : Math.min(n - 1, worstPeakIdx + 1);
    out[hitIdx] = (out[hitIdx] ?? 0) - fxWeight * proxyDiscount;
  }
  return out;
}

export function maxDrawdown(series: Float64Array): number {
  let value = 1;
  let peak = 1;
  let worst = 0;
  for (let i = 0; i < series.length; i += 1) {
    value *= 1 + (series[i] ?? 0);
    if (value > peak) peak = value;
    const drawdown = peak > 0 ? (peak - value) / peak : 0;
    if (drawdown > worst) worst = drawdown;
  }
  return worst;
}

export interface HistoricalStressResult {
  worstMdd: number;
  byEpisode: { id: string; worstMdd: number }[];
}

/** Contour 1 — worst drawdown across real episodes and proxy discounts. */
export function evalHistoricalDrawdown(
  weights: Weights,
  episodes: HistoricalEpisode[] = HISTORICAL_EPISODES,
  discounts: readonly number[] = PROXY_DISCOUNTS,
): HistoricalStressResult {
  const byEpisode = episodes.map((episode) => {
    let worst = 0;
    for (const discount of discounts) {
      worst = Math.max(worst, maxDrawdown(portfolioReturnSeries(weights, episode, discount)));
    }
    return { id: episode.id, worstMdd: worst };
  });
  return { worstMdd: Math.max(0, ...byEpisode.map((e) => e.worstMdd)), byEpisode };
}

export interface BootstrapConfig {
  paths?: number;
  horizonYears?: number;
  avgBlockLen?: number;
  seed?: number;
  mode?: "express" | "full";
}

export interface BootstrapResult {
  mode: "express" | "full";
  paths: number;
  seed: number;
  avgBlockLen: number;
  probExceedStop: number;
  cvar95Mdd: number;
}

/** Contour 2 — stationary block bootstrap (Politis–Romano) on a scalar 1D return series. */
export function runBlockBootstrap(
  portfolioReturns: Float64Array,
  dStop: number,
  config: BootstrapConfig = {},
): BootstrapResult {
  const mode = config.mode ?? "full";
  const paths = config.paths
    ?? (mode === "express" ? EXPRESS_PATHS : mode === "full" ? FULL_PATHS : DEFAULT_PATHS);
  const avgBlockLen = config.avgBlockLen ?? AVG_BLOCK_LEN;
  const seed = config.seed ?? BOOTSTRAP_SEED;
  const horizonDays = Math.max(1, Math.round((config.horizonYears ?? 5) * 252));
  const n = portfolioReturns.length;
  if (n === 0 || paths <= 0) {
    return { mode, paths: Math.max(0, paths), seed, avgBlockLen, probExceedStop: 0, cvar95Mdd: 0 };
  }

  const random = mulberry32(seed);
  const newStart = 1 / avgBlockLen;
  const mdds: number[] = [];
  let exceed = 0;
  for (let p = 0; p < paths; p += 1) {
    let index = Math.floor(random() * n);
    let value = 1;
    let peak = 1;
    let worst = 0;
    for (let t = 0; t < horizonDays; t += 1) {
      value *= 1 + (portfolioReturns[index] ?? 0);
      if (value > peak) peak = value;
      const drawdown = peak > 0 ? (peak - value) / peak : 0;
      if (drawdown > worst) worst = drawdown;
      index = random() < newStart ? Math.floor(random() * n) : (index + 1) % n;
    }
    mdds.push(worst);
    if (worst > dStop) exceed += 1;
  }

  mdds.sort((a, b) => b - a);
  const tailCount = Math.max(1, Math.ceil(paths * MDD_ALPHA));
  let tailSum = 0;
  for (let i = 0; i < tailCount; i += 1) tailSum += mdds[i] ?? 0;
  return {
    mode,
    paths,
    seed,
    avgBlockLen,
    probExceedStop: exceed / paths,
    cvar95Mdd: tailSum / tailCount,
  };
}

export interface SyntheticStressResult {
  worstLoss: number;
  scenarios: { id: string; titleRu: string; loss: number }[];
}

function classRateLoss(params: AssetClassParams, rateShock: number): number {
  const effectiveShock = rateShock * (params.rubRateBeta ?? 1);
  if (effectiveShock <= 0 || params.durationYears <= 0) return 0;
  const gain = -params.durationYears * effectiveShock
    + 0.5 * params.convexity * effectiveShock * effectiveShock;
  return Math.max(0, -gain);
}

/** Contour 3 — calibrated analytic shock matrix (methodology §5.3). */
export function runCalibratedStress(
  weights: Weights,
  params: Record<AssetClassId, AssetClassParams> = ASSET_PARAMS,
  scenarios: ShockScenario[] = SHOCK_SCENARIOS,
): SyntheticStressResult {
  const result = scenarios.map((scenario) => {
    const rateShock = scenario.rateShockBp / 10_000;
    let loss = 0;
    for (const id of ASSET_ORDER) {
      const fixed = scenario.fixedLoss[id] ?? 0;
      // Знак сохраняем: отрицательная потеря = прибыль хеджа (валютные классы
      // в девальвационном сценарии). Кламп — только на уровне портфеля ниже.
      const total = fixed + classRateLoss(params[id], rateShock);
      loss += (weights[id] ?? 0) * total;
    }
    return { id: scenario.id, titleRu: scenario.titleRu, loss };
  });
  return { worstLoss: Math.max(0, ...result.map((r) => r.loss)), scenarios: result };
}

/** Linear G5 stress loss rows wᵀL_k ≤ D_test (worst replacement proxy discount). */
export function buildStressLossRows(
  scenarios: ShockScenario[] = SHOCK_SCENARIOS,
  params: Record<AssetClassId, AssetClassParams> = ASSET_PARAMS,
): number[][] {
  const worstDiscount = Math.max(...PROXY_DISCOUNTS);
  return scenarios.map((scenario) => {
    const rateShock = scenario.rateShockBp / 10_000;
    return ASSET_ORDER.map((id) => {
      const fixed = scenario.fixedLoss[id] ?? 0;
      const proxy = id === "replacement_bonds" ? worstDiscount : 0;
      return fixed + classRateLoss(params[id], rateShock) + proxy;
    });
  });
}

const MAHALANOBIS_MIN = 2.5;

/** Contour 4 — closed-form reverse stress and Mahalanobis distance. */
export function computeReverseStress(
  weights: Weights,
  mu: number[],
  sigmaStress: Matrix,
  dStop: number,
): ReverseStressResult {
  const wFull = weightsToVector(weights);
  const wMarket = MARKET_INDICES.map((index) => wFull[index] ?? 0);
  const muMarket = MARKET_INDICES.map((index) => mu[index] ?? 0);
  const sigmaMarket = extractMarketSigma(sigmaStress);
  const sigmaW = matVec(sigmaMarket, wMarket);
  const varW = dot(wMarket, sigmaW);
  const shockVector = {} as Weights;
  for (const id of ASSET_ORDER) shockVector[id] = 0;
  if (!(varW > ZERO_VARIANCE)) {
    return {
      shockVector,
      mahalanobisDistance: Number.POSITIVE_INFINITY,
      passesDistanceGate: true,
    };
  }
  // Детерминированный доход вкладов входит в числитель: μ_dep·w_dep не снижается
  // рыночным шоком (σ-строка вкладов нулевая), поэтому участвует в условии пробоя.
  const numerator = dStop + dot(wFull, mu);
  MARKET_INDICES.forEach((assetIndex, i) => {
    shockVector[ASSET_ORDER[assetIndex]!] = (muMarket[i] ?? 0)
      - (numerator / varW) * (sigmaW[i] ?? 0);
  });
  const distance = Math.abs(numerator) / Math.sqrt(varW);
  return {
    shockVector,
    mahalanobisDistance: distance,
    passesDistanceGate: distance >= MAHALANOBIS_MIN,
  };
}
