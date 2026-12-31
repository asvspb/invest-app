/**
 * @fileoverview RMLI Этап R2, Уровень 2: Split Conformal [P10..P90],
 * байесовская P(y > cash), Purged Walk-Forward оценка с каузальным Brier
 * и OOS-гейтом post-2022, живой прогноз и 5-триггерный гейт «Не знаю».
 * Анти-утечка: pCal и интервалы считаются строго по ранее завершённым
 * OOS-остаткам (s + h <= t), без заглядывания в будущее.
 */

import { quantile } from "./portfolio-matrix";
import { buildPurgedWalkForwardSplits } from "./rmli-stats";
import { fitTimeDecayedRidge, predictRidgeWithDrivers, selectRidgeAlphaPurged } from "./rmli-ridge";
import { RMLI_POST_2022_START, type RmliHorizonDays } from "./rmli-types";
import {
  RMLI_ABSTAIN_PROB_BAND, RMLI_ABSTAIN_SE_MULT, RMLI_CONFORMAL_ALPHA, RMLI_GATE_REASONS_RU,
  RMLI_MIN_ACTIVE_FEATURES, RMLI_MIN_OOS_POST2022, RMLI_PROB_PRIOR_NEFF, RMLI_TX_COST_BY_MARKET,
  type RmliAbstainReason, type RmliFeatureColumn, type RmliMarketForecast, type RmliOosMetrics,
  type RmliTxMarketId,
} from "./rmli-model-types";

const CAUSAL_MIN_RESIDUALS = 20;
const CONFORMAL_MIN_RESIDUALS = 10;
const EVAL_MIN_TRAIN_OBS = 252;
const EVAL_WF_STEP_OBS = 63;
const CLIMATOLOGY_FLOOR = 1e-9;
const PROB_FLOOR = 1e-12;
/** Жёсткий предел отката live-якоря: не глубже 5 торговых дней (1 неделя). */
const RMLI_LIVE_ANCHOR_LOOKBACK = 5;

/** Откат live-якоря ≤5 торг. дней до точки с ≥4 конечными фичами; иначе lastIndex. */
export function resolveLiveAnchorIndex(featureCols: readonly RmliFeatureColumn[], lastIndex: number): number {
  if (lastIndex < 0) return -1;
  const isFiniteAt = (idx: number) =>
    featureCols.filter((col) => {
      const v = col.values[idx];
      return v !== undefined && v !== null && Number.isFinite(v);
    }).length;
  for (let idx = lastIndex; idx >= Math.max(0, lastIndex - RMLI_LIVE_ANCHOR_LOOKBACK); idx -= 1) {
    if (isFiniteAt(idx) >= RMLI_MIN_ACTIVE_FEATURES) return idx;
  }
  return lastIndex;
}

export interface ConformalInterval { p10: number; p50: number; p90: number; rmse: number; seOos: number }
export interface RmliOosPoint { t: number; yhat: number; y: number | null; residual: number | null }
export interface EvaluateParams {
  featureCols: readonly RmliFeatureColumn[];
  y: ReadonlyArray<number | null>;
  axisDates: readonly string[];
  horizonDays: RmliHorizonDays;
  market: RmliTxMarketId;
}
export interface RmliMarketEvaluation { points: RmliOosPoint[]; oosFull: RmliOosMetrics; oosPost2022: RmliOosMetrics }

function rmseOf(residuals: readonly number[]): number {
  if (residuals.length === 0) return 0;
  return Math.sqrt(residuals.reduce((acc, r) => acc + r * r, 0) / residuals.length);
}

/** Асимметричные конформные ранги 80%-го покрытия; n < 10 → null. */
export function computeConformalInterval(pointPred: number, residuals: readonly number[], effectiveN: number): ConformalInterval | null {
  const n = residuals.length;
  if (n < CONFORMAL_MIN_RESIDUALS) return null;
  const sorted = [...residuals].sort((a, b) => a - b);
  const loIdx = Math.max(0, Math.floor((n + 1) * (RMLI_CONFORMAL_ALPHA / 2)) - 1);
  const hiIdx = Math.min(n - 1, Math.ceil((n + 1) * (1 - RMLI_CONFORMAL_ALPHA / 2)) - 1);
  return {
    p10: pointPred + sorted[loIdx]!,
    p50: pointPred + quantile(sorted, 0.5),
    p90: pointPred + sorted[hiIdx]!,
    rmse: rmseOf(sorted),
    seOos: rmseOf(sorted) / Math.sqrt(Math.max(1, effectiveN)),
  };
}

/** Сглаженная эмпирическая CDF + байесовское сжатие к 0.5; строго (0, 1). */
export function computeCalibratedProbUp(pointPred: number, residuals: readonly number[], effectiveN: number): number {
  if (residuals.length === 0) return 0.5;
  const scale = Math.max(1e-4, 0.25 * rmseOf(residuals));
  const pRaw = residuals.reduce((acc, r) => acc + 1 / (1 + Math.exp(-(pointPred + r) / scale)), 0) / residuals.length;
  const shrink = effectiveN / (effectiveN + RMLI_PROB_PRIOR_NEFF);
  return Math.max(PROB_FLOOR, Math.min(1 - PROB_FLOOR, 0.5 + shrink * (pRaw - 0.5)));
}

export interface AnnotatedPoint extends RmliOosPoint {
  pCal: number;
  /** Климатология P(y>0) по фактам с s + h <= t (строго каузально, до срезов). */
  pClimatology: number;
  covered: boolean | null;
  conformalEligible: boolean;
}

/** Каузальная аннотация: pCal/pClimatology/покрытие только по точкам s + h <= t. */
export function annotateCausal(points: readonly RmliOosPoint[], horizonDays: number): AnnotatedPoint[] {
  const done: number[] = [];
  let doneYCount = 0;
  let doneWins = 0;
  let queued = 0;
  return points.map((p) => {
    while (queued < points.length && points[queued]!.t + horizonDays <= p.t) {
      const prev = points[queued]!;
      if (prev.residual !== null) done.push(prev.residual);
      if (prev.y !== null) {
        doneYCount += 1;
        if (prev.y > 0) doneWins += 1;
      }
      queued += 1;
    }
    const eligible = done.length >= CAUSAL_MIN_RESIDUALS;
    const effN = Math.max(1, done.length / horizonDays);
    const interval = eligible ? computeConformalInterval(p.yhat, done, effN) : null;
    const pClimatology = doneYCount >= CAUSAL_MIN_RESIDUALS ? doneWins / doneYCount : 0.5;
    return {
      ...p,
      pCal: eligible ? computeCalibratedProbUp(p.yhat, done, effN) : 0.5,
      pClimatology,
      covered: interval !== null && p.y !== null ? p.y >= interval.p10 && p.y <= interval.p90 : null,
      conformalEligible: interval !== null,
    };
  });
}

function meanOf(values: readonly number[]): number {
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

/** Чистая OOS-доходность после издержек на неперекрывающейся ребалансировке. */
function netExcessReturnAnn(rows: readonly AnnotatedPoint[], horizonDays: number, txCost: number, longOnly: boolean): number | null {
  let lastT = Number.NEGATIVE_INFINITY;
  let prevPos = 0;
  const stepNet: number[] = [];
  for (const p of rows) {
    if (p.t - lastT < horizonDays) continue;
    lastT = p.t;
    const pos = p.yhat > txCost ? 1 : (!longOnly && p.yhat < -txCost ? -1 : 0);
    stepNet.push(pos * (p.y as number) - Math.abs(pos - prevPos) * (txCost / 2));
    prevPos = pos;
  }
  return stepNet.length === 0 ? null : (252 / horizonDays) * meanOf(stepNet);
}

function gateOf(count: number, bss: number | null, net: number | null): { gatePassed: boolean; gateReason: string } {
  if (count < RMLI_MIN_OOS_POST2022) return { gatePassed: false, gateReason: RMLI_GATE_REASONS_RU.insufficient_oos! };
  if (bss === null || bss <= 0) return { gatePassed: false, gateReason: RMLI_GATE_REASONS_RU.brier_not_skillful! };
  if (net === null || net <= 0) return { gatePassed: false, gateReason: RMLI_GATE_REASONS_RU.net_not_positive! };
  return { gatePassed: true, gateReason: RMLI_GATE_REASONS_RU.gate_passed! };
}

function sliceMetrics(points: readonly AnnotatedPoint[], horizonDays: number, market: RmliTxMarketId): RmliOosMetrics {
  const rows = points.filter((p) => p.y !== null);
  if (rows.length === 0) return emptyMetrics();
  const txCost = RMLI_TX_COST_BY_MARKET[market];
  const effectiveN = Math.max(1, rows.length / horizonDays);
  // Строго каузальная климатология: pClimatology уже посчитана в annotateCausal
  // по фактам s + h <= t — тот же информационный горизонт, что у pCal.
  const brierClimatology = meanOf(rows.map((p) => (p.pClimatology - ((p.y as number) > 0 ? 1 : 0)) ** 2));
  const brierModel = meanOf(rows.map((p) => (p.pCal - ((p.y as number) > 0 ? 1 : 0)) ** 2));
  const bss = brierClimatology <= CLIMATOLOGY_FLOOR ? 0 : 1 - brierModel / brierClimatology;
  const hits = rows.filter((p) => (p.yhat > 0) === ((p.y as number) > 0)).length;
  const eligible = rows.filter((p) => p.conformalEligible && p.covered !== null);
  const net = netExcessReturnAnn(rows, horizonDays, txCost, market !== "export_vs_domestic");
  const gate = gateOf(rows.length, bss, net);
  return {
    oosCount: rows.length,
    effectiveN,
    maeModel: meanOf(rows.map((p) => Math.abs(p.residual as number))),
    maeZeroExcess: meanOf(rows.map((p) => Math.abs(p.y as number))),
    brierModel,
    brierClimatology,
    brierSkillScore: bss,
    // P2-2 R2: rows.length > 0 гарантирован выше; 0 попаданий = строго 0, не null.
    directionalHitRate: hits / rows.length,
    netExcessReturnAnn: net,
    conformalCoverage80: eligible.length > 0 ? eligible.filter((p) => p.covered).length / eligible.length : null,
    gatePassed: gate.gatePassed,
    gateReason: gate.gateReason,
  };
}

function emptyMetrics(): RmliOosMetrics {
  return {
    oosCount: 0, effectiveN: 0, maeModel: null, maeZeroExcess: null, brierModel: null,
    brierClimatology: null, brierSkillScore: null, directionalHitRate: null,
    netExcessReturnAnn: null, conformalCoverage80: null, gatePassed: false,
    gateReason: RMLI_GATE_REASONS_RU.insufficient_oos!,
  };
}

/** Purged Walk-Forward: fold alpha → модель → каузальные OOS-точки + метрики. */
export function evaluateMarketHorizonModel(params: EvaluateParams): RmliMarketEvaluation {
  const folds = buildPurgedWalkForwardSplits({
    totalObs: params.axisDates.length, horizonDays: params.horizonDays,
    minTrainObs: EVAL_MIN_TRAIN_OBS, stepObs: EVAL_WF_STEP_OBS, mode: "expanding",
  });
  const points: RmliOosPoint[] = [];
  for (const fold of folds) {
    const alpha = selectRidgeAlphaPurged({
      featureCols: params.featureCols, y: params.y, axisDates: params.axisDates,
      trainIndices: fold.trainIndices, horizonDays: params.horizonDays,
    });
    const model = fitTimeDecayedRidge({
      featureCols: params.featureCols, y: params.y, axisDates: params.axisDates,
      trainIndices: fold.trainIndices, horizonDays: params.horizonDays,
      anchorIndex: fold.testIndices[0]!, alpha,
    });
    if (model === null) continue;
    for (const t of fold.testIndices) {
      const pred = predictRidgeWithDrivers(model, params.featureCols, t);
      if (pred === null) continue;
      const target = params.y[t];
      const y = target !== null && target !== undefined && Number.isFinite(target) ? target : null;
      points.push({ t, yhat: pred.point, y, residual: y === null ? null : y - pred.point });
    }
  }
  const annotated = annotateCausal(points, params.horizonDays);
  const post = annotated.filter((p) => params.axisDates[p.t]! >= RMLI_POST_2022_START);
  return {
    points,
    oosFull: sliceMetrics(annotated, params.horizonDays, params.market),
    oosPost2022: sliceMetrics(post, params.horizonDays, params.market),
  };
}

function abstainForecast(params: EvaluateParams & { evaluation: RmliMarketEvaluation }, activeFeatureCount: number): RmliMarketForecast {
  return {
    market: params.market, horizonDays: params.horizonDays, status: "abstain",
    abstainReasons: ["insufficient_factors"],
    pointExcessLog: null, p10ExcessLog: null, p50ExcessLog: null, p90ExcessLog: null,
    probAboveCash: null, seOosLog: null, txCostLog: RMLI_TX_COST_BY_MARKET[params.market],
    topDrivers: [], oosPost2022: params.evaluation.oosPost2022, oosFull: params.evaluation.oosFull,
    selectedAlpha: null, activeFeatureCount,
  };
}

/** Живой прогноз + 5-триггерный гейт «Не знаю». */
export function buildMarketForecast(params: EvaluateParams & { evaluation: RmliMarketEvaluation }): RmliMarketForecast {
  const txCost = RMLI_TX_COST_BY_MARKET[params.market];
  const lastIndex = params.axisDates.length - 1;
  const liveIndex = resolveLiveAnchorIndex(params.featureCols, lastIndex);
  const trainIndices: number[] = [];
  for (let s = 0; s <= liveIndex - params.horizonDays; s += 1) trainIndices.push(s);
  const alpha = selectRidgeAlphaPurged({
    featureCols: params.featureCols, y: params.y, axisDates: params.axisDates,
    trainIndices, horizonDays: params.horizonDays, requiredFiniteAtIndex: liveIndex,
  });
  const model = fitTimeDecayedRidge({
    featureCols: params.featureCols, y: params.y, axisDates: params.axisDates,
    trainIndices, horizonDays: params.horizonDays, anchorIndex: liveIndex + 1, alpha,
    requiredFiniteAtIndex: liveIndex,
  });
  if (model === null) return abstainForecast(params, 0);
  const pred = predictRidgeWithDrivers(model, params.featureCols, liveIndex);
  if (pred === null) return abstainForecast(params, model.activeColIds.length);
  const postResiduals = params.evaluation.points
    .filter((p) => params.axisDates[p.t]! >= RMLI_POST_2022_START && p.residual !== null)
    .map((p) => p.residual as number);
  const fullResiduals = params.evaluation.points.filter((p) => p.residual !== null).map((p) => p.residual as number);
  const usePost = postResiduals.length >= RMLI_MIN_OOS_POST2022;
  const pool = usePost ? postResiduals : fullResiduals;
  const effN = usePost ? params.evaluation.oosPost2022.effectiveN : params.evaluation.oosFull.effectiveN;
  const interval = computeConformalInterval(pred.point, pool, effN);
  const prob = computeCalibratedProbUp(pred.point, pool, effN);
  const reasons: RmliAbstainReason[] = [];
  if (model.activeColIds.length < RMLI_MIN_ACTIVE_FEATURES) reasons.push("insufficient_factors");
  if (params.evaluation.oosPost2022.oosCount < RMLI_MIN_OOS_POST2022) reasons.push("insufficient_oos");
  if (!params.evaluation.oosPost2022.gatePassed) reasons.push("oos_gate_failed");
  if (Math.abs(prob - 0.5) < RMLI_ABSTAIN_PROB_BAND) reasons.push("prob_band");
  // interval === null (< 10 завершённых остатков) — шестое, неспецифицированное ТЗ
  // условие below_cost_hurdle: при неизвестной se честно воздерживаемся (TD-74).
  if (interval === null || Math.abs(pred.point) <= txCost + RMLI_ABSTAIN_SE_MULT * interval.seOos) reasons.push("below_cost_hurdle");
  return {
    market: params.market, horizonDays: params.horizonDays,
    status: reasons.length > 0 ? "abstain" : pred.point > 0 ? "above_cash" : "below_cash",
    abstainReasons: reasons,
    pointExcessLog: pred.point,
    p10ExcessLog: interval?.p10 ?? null, p50ExcessLog: interval?.p50 ?? null, p90ExcessLog: interval?.p90 ?? null,
    probAboveCash: prob, seOosLog: interval?.seOos ?? null, txCostLog: txCost,
    topDrivers: pred.drivers, oosPost2022: params.evaluation.oosPost2022, oosFull: params.evaluation.oosFull,
    selectedAlpha: model.alpha, activeFeatureCount: model.activeColIds.length,
  };
}
