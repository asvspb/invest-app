/**
 * @fileoverview GLI Этап G2: сборка трёхконтурного ансамбля золота — описательные
 * 6 субиндексов с прогревом EWMA суверенной премии, Purged Walk-Forward против
 * Gold-AR(4) на срезе post_2022 (4-условный гейт), ковариационно-нормированный
 * GLI_t ∈ [-100,+100], HAR-RV-X с гарантией non-degradation, Split Conformal
 * [P10..P90], гейт «Не знаю» и детерминированные условия отмены.
 * docs/ai/spec-gli-stage2.md §2.5. Чистый модуль: без DOM/HTTP, TD-49 = 0.
 */

import { computeCausalRobustZ } from "./rmli-transforms";
import { annotateCausal, type AnnotatedPoint, type RmliOosPoint } from "./rmli-calibration";
import { buildPurgedWalkForwardSplits, normalCdf } from "./rmli-stats";
import { dieboldMarianoT } from "./rmli-incremental";
import { computeNonNullStreak } from "./gli-factors";
import { computeGoldExecutionTargets } from "./gli-bench";
import {
  fitGliTimeDecayedRidge,
  selectGliAlphaPurged,
  type GliRidgeModel,
} from "./gli-ridge";
import {
  GLI_CANDIDATE_SPECS,
  GLI_POST_2022_START,
  GLI_SUBINDICES,
  type GliCandidateId,
  type GliSubindexId,
} from "./gli-types";
import {
  GLI_FALLBACK_ALPHA,
  GLI_DM_GATE_MAX_T,
  GLI_EXCHANGE_HURDLE_LOG,
  GLI_HALF_LIFE_DAYS,
  GLI_LIVE_ANCHOR_LOOKBACK,
  GLI_MIN_OOS_POST2022,
  GLI_SOVEREIGN_WARMUP_BARS,
  type GliOosMetrics,
} from "./gli-model-types";

export interface GliEnsembleInputs {
  axisDates: readonly string[];
  candles: ReadonlyArray<{ date: string; open: number; high: number; low: number; close: number }>;
  rawFeatures: Record<GliCandidateId, Array<number | null>>;
  vintagesSynced: boolean;
}

const TAIL_Z_WINDOW = 504;
const SIGNAL_EPS = 0.001;
const ANNOT_WARMUP_POINTS = 750;

const isVal = (v: number | null | undefined): v is number =>
  v !== null && v !== undefined && Number.isFinite(v);

function emptyMetrics(): GliOosMetrics {
  return { oosCount: 0, effectiveN: 0, oosRmseAr: 0, oosRmseModel: 0, oosRmseRatio: 1,
    dmTStatVsAr: 0, dmPValueOneSided: 1, brierModel: 0, brierClimatology: 0,
    brierSkillScore: 0, directionalHitRate: 0, conformalCoverage80: 0, netReturnAnn: 0, gatePassed: false };
}

interface PairedPoint {
  t: number; yhat: number; yhat0: number; y: number;
  pCal: number; pClimatology: number; covered: boolean | null;
}

function netReturnAnn(pairs: ReadonlyArray<PairedPoint>, h: number): number {
  let lastT = Number.NEGATIVE_INFINITY;
  const stepNet: number[] = [];
  for (const p of pairs) {
    if (p.t < lastT + h + 1) continue;
    lastT = p.t;
    const pos = p.yhat > GLI_EXCHANGE_HURDLE_LOG ? 1 : 0;
    stepNet.push(pos * (Math.exp(p.y) - 1) - pos * GLI_EXCHANGE_HURDLE_LOG);
  }
  return stepNet.length === 0 ? 0 : (252 / h) * (stepNet.reduce((a, v) => a + v, 0) / stepNet.length);
}

/** GliOosMetrics по парным точкам среза (full или post_2022) + 4-условный гейт. */
function metricsFromPairs(pairs: ReadonlyArray<PairedPoint>, h: number, exoCount: number): GliOosMetrics {
  if (pairs.length === 0) return emptyMetrics();
  const e1 = pairs.map((p) => p.yhat - p.y);
  const e0 = pairs.map((p) => p.yhat0 - p.y);
  const d = e1.map((v, i) => v * v - e0[i]! * e0[i]!);
  const dm = dieboldMarianoT(d, h + 1);
  const rmse0 = Math.sqrt(e0.reduce((a, v) => a + v * v, 0) / e0.length);
  const rmse1 = Math.sqrt(e1.reduce((a, v) => a + v * v, 0) / e1.length);
  const brierModel = pairs.reduce((a, p) => a + (p.pCal - (p.y > 0 ? 1 : 0)) ** 2, 0) / pairs.length;
  const brierClim = pairs.reduce((a, p) => a + (p.pClimatology - (p.y > 0 ? 1 : 0)) ** 2, 0) / pairs.length;
  const covered = pairs.filter((p) => p.covered !== null);
  const signaled = pairs.filter((p) => Math.abs(p.yhat) > SIGNAL_EPS);
  const metrics: GliOosMetrics = {
    oosCount: pairs.length,
    effectiveN: dm.nEff,
    oosRmseAr: rmse0,
    oosRmseModel: rmse1,
    oosRmseRatio: rmse0 > 0 ? rmse1 / rmse0 : 1,
    dmTStatVsAr: dm.t,
    dmPValueOneSided: normalCdf(dm.t),
    brierModel,
    brierClimatology: brierClim,
    brierSkillScore: brierClim > 0 ? 1 - brierModel / brierClim : 0,
    directionalHitRate: signaled.length > 0
      ? signaled.filter((p) => Math.sign(p.yhat) === Math.sign(p.y)).length / signaled.length : 0,
    conformalCoverage80: covered.length > 0
      ? covered.filter((p) => p.covered === true).length / covered.length : 0,
    netReturnAnn: netReturnAnn(pairs, h),
    gatePassed: false,
  };
  metrics.gatePassed = exoCount > 0 && metrics.oosCount >= GLI_MIN_OOS_POST2022
    && metrics.oosRmseRatio < 1 && metrics.dmTStatVsAr <= GLI_DM_GATE_MAX_T
    && metrics.brierSkillScore > 0 && metrics.netReturnAnn > 0;
  return metrics;
}

/** Откат live-якоря ≤5 торг. дней до точки, где все колонки конечны. */
export function resolveGliLiveAnchor(
  cols: ReadonlyArray<ReadonlyArray<number | null>>,
  lastIndex: number,
): number {
  for (let idx = lastIndex; idx >= Math.max(0, lastIndex - GLI_LIVE_ANCHOR_LOOKBACK); idx -= 1) {
    if (cols.every((col) => isVal(col[idx]))) return idx;
  }
  return lastIndex;
}

interface FitCols {
  arCols: ReadonlyArray<ReadonlyArray<number | null>>;
  exoCols: ReadonlyArray<ReadonlyArray<number | null>>;
}

function fitRidgeOn(cols: FitCols, y: ReadonlyArray<number | null>, train: readonly number[],
  anchor: number, h: number, alpha: number): GliRidgeModel | null {
  return fitGliTimeDecayedRidge({ arCols: cols.arCols, exogenousCols: cols.exoCols, y, trainIndices: train, horizonDays: h, anchorIndex: anchor, alpha, halfLifeDays: GLI_HALF_LIFE_DAYS });
}

const linearPoint = (model: GliRidgeModel, cols: ReadonlyArray<ReadonlyArray<number | null>>, t: number): number | null => {
  let point = model.intercept;
  for (let j = 0; j < cols.length; j += 1) {
    if (!isVal(cols[j]![t])) return null;
    point += model.betas[j]! * (cols[j]![t] as number);
  }
  return point;
};

export interface GliModelEval {
  annotated: AnnotatedPoint[];
  oosFull: GliOosMetrics;
  oosPost2022: GliOosMetrics;
  selectedAlpha: number | null;
  postYhatByT: Map<number, number>;
  postYhatSd: number;
}

/** Парный Purged Walk-Forward Gold-AR(4) vs Gold-AR(4)+exogenous; гейт по post_2022. */
export function evaluateGliModelVsGoldAr(params: {
  axisDates: readonly string[];
  closes: ReadonlyArray<number>;
  arCols: ReadonlyArray<ReadonlyArray<number | null>>;
  exoCols: ReadonlyArray<ReadonlyArray<number | null>>;
  h: number;
}): GliModelEval {
  const { axisDates, closes, arCols, exoCols, h } = params;
  const y = computeGoldExecutionTargets(
    axisDates.map((date, i) => ({ date, open: closes[i]!, close: closes[i]! })), h);
  const folds = buildPurgedWalkForwardSplits({
    totalObs: axisDates.length, horizonDays: h + 1, minTrainObs: 252, stepObs: 63 });
  const pred0ByT = new Map<number, number>();
  const points: RmliOosPoint[] = [];
  let selectedAlpha: number | null = null;
  for (const fold of folds) {
    const anchor = fold.testIndices[0]!;
    const model0 = fitRidgeOn({ arCols, exoCols: [] }, y, fold.trainIndices, anchor, h, GLI_FALLBACK_ALPHA);
    const alpha1 = selectGliAlphaPurged({ arCols, exogenousCols: exoCols, y, trainIndices: fold.trainIndices, horizonDays: h, anchorIndex: anchor });
    const model1 = fitRidgeOn({ arCols, exoCols }, y, fold.trainIndices, anchor, h, alpha1);
    if (model1 !== null && model0 !== null) selectedAlpha = alpha1;
    for (const t of fold.testIndices) {
      const target = y[t];
      if (!isVal(target) || model0 === null || model1 === null) continue;
      const p0 = linearPoint(model0, arCols, t);
      const p1 = linearPoint(model1, [...arCols, ...exoCols], t);
      if (p0 === null || p1 === null) continue;
      pred0ByT.set(t, p0);
      points.push({ t, yhat: p1, y: target, residual: p1 - target });
    }
  }
  // annotateCausal стоит O(P² log) (сортировка пула на каждой точке): подаём
  // хвост от (первая post_2022 − ANNOT_WARMUP_POINTS); срез post_2022 полон,
  // oosFull покрывает область аннотации (>= 2021-09 на живой БД).
  const firstPost = axisDates.findIndex((d) => d >= GLI_POST_2022_START);
  const annotStart = Math.max(0, (firstPost < 0 ? axisDates.length : firstPost) - ANNOT_WARMUP_POINTS);
  const annotated = annotateCausal(points.filter((p) => p.t >= annotStart), h + 1);
  const pairs: PairedPoint[] = annotated
    .map((p) => ({ t: p.t, yhat: p.yhat, yhat0: pred0ByT.get(p.t) ?? p.yhat, y: p.y ?? NaN,
      pCal: p.pCal, pClimatology: p.pClimatology, covered: p.covered }))
    .filter((p) => isVal(p.y));
  const post = pairs.filter((p) => (axisDates[p.t] ?? "") >= GLI_POST_2022_START);
  const postYhatByT = new Map(post.map((p) => [p.t, p.yhat]));
  const postYhat = post.map((p) => p.yhat);
  const mean = postYhat.length > 0 ? postYhat.reduce((a, v) => a + v, 0) / postYhat.length : 0;
  const postYhatSd = postYhat.length > 1
    ? Math.sqrt(postYhat.reduce((a, v) => a + (v - mean) ** 2, 0) / (postYhat.length - 1)) : 0;
  return {
    annotated,
    oosFull: metricsFromPairs(pairs, h, exoCols.length),
    oosPost2022: metricsFromPairs(post, h, exoCols.length),
    selectedAlpha,
    postYhatByT,
    postYhatSd,
  };
}

/** Описательные 6 субиндексов + суверенная премия с контрактом прогрева EWMA. */
export function computeGliDescriptiveState(inputs: GliEnsembleInputs, liveIndex: number): {
  subindices: Record<GliSubindexId, number | null>;
  sovereignPremium: { zScore: number | null; ewmaStreakBars: number; warmupComplete: boolean };
} {
  const sovereignRaw = inputs.rawFeatures.sovereign_prem_z ?? [];
  const streak = computeNonNullStreak(sovereignRaw.slice(Math.max(0, liveIndex - TAIL_Z_WINDOW), liveIndex + 1));
  const ewmaStreakBars = streak[streak.length - 1] ?? 0;
  const warmupComplete = ewmaStreakBars >= GLI_SOVEREIGN_WARMUP_BARS;
  const bySubindex = new Map<GliSubindexId, number[]>();
  for (const spec of GLI_CANDIDATE_SPECS) {
    if (spec.id === "sovereign_prem_z" && !warmupComplete) continue;
    const raw = (inputs.rawFeatures[spec.id] ?? []).slice(Math.max(0, liveIndex - TAIL_Z_WINDOW), liveIndex + 1);
    const z = computeCausalRobustZ(raw)[raw.length - 1];
    if (!isVal(z)) continue;
    const bucket = bySubindex.get(spec.subindex) ?? [];
    bucket.push(z * spec.polarity);
    bySubindex.set(spec.subindex, bucket);
  }
  const subindices = {} as Record<GliSubindexId, number | null>;
  for (const s of GLI_SUBINDICES) {
    const vals = bySubindex.get(s) ?? [];
    subindices[s] = vals.length > 0 ? vals.reduce((a, v) => a + v, 0) / vals.length : null;
  }
  const sovereignTail = sovereignRaw.slice(Math.max(0, liveIndex - TAIL_Z_WINDOW), liveIndex + 1);
  const sovereignZ = computeCausalRobustZ(sovereignTail)[sovereignTail.length - 1] ?? null;
  return {
    subindices,
    sovereignPremium: { zScore: sovereignZ, ewmaStreakBars, warmupComplete },
  };
}
