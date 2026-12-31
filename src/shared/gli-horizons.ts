/**
 * @fileoverview GLI Этап G2 (часть 2): HAR-RV-X с гарантией non-degradation,
 * боевой прогноз горизонта с Split Conformal, гейт «Не знаю» (6 причин abstain
 * из ТЗ §2.5.5), детерминированные условия отмены, сводные контуры и
 * ковариационно-нормированный GLI_t ∈ [-100,+100]. docs/ai/spec-gli-stage2.md §2.5.
 */

import {
  computeCalibratedProbUp,
  computeConformalInterval,
  type ConformalInterval,
} from "./rmli-calibration";
import { evaluateGoldChannelHurdles } from "./gli-bench";
import { buildGliVolatilityForecast } from "./gli-volatility";
import {
  fitGliTimeDecayedRidge,
  predictGliRidgeWithShapley,
  selectGliAlphaPurged,
  type FitGliRidgeParams,
} from "./gli-ridge";
import {
  resolveGliLiveAnchor,
  type GliEnsembleInputs,
  type GliModelEval,
} from "./gli-ensemble";
import { GLI_CONTOUR_LABELS_RU } from "./gli-types";
import {
  GLI_ABSTAIN_PROB_BAND,
  GLI_ABSTAIN_SE_MULT,
  GLI_ADMITTED_EXOGENOUS_BY_CONTOUR,
  GLI_CONTOUR_PRIMARY_HORIZON,
  GLI_CONTOURS,
  GLI_EXCHANGE_HURDLE_LOG,
  GLI_HALF_LIFE_DAYS,
  GLI_MIN_OOS_POST2022,
  type GliAbstainReason,
  type GliContourId,
  type GliContourSummary,
  type GliDirectionalStatus,
  type GliHorizonDays,
  type GliHorizonForecast,
  type GliOosMetrics,
  type GliShapleyDriver,
} from "./gli-model-types";

const LIVE_TRAIN_TAIL = 3000;
const CONFORMAL_MIN_POOL = 10;

const isVal = (v: number | null | undefined): v is number =>
  v !== null && v !== undefined && Number.isFinite(v);

export interface GliLiveForecast {
  pointLog: number | null;
  drivers: GliShapleyDriver[];
  interval: ConformalInterval | null;
  probUp: number | null;
}

/** Боевой прогноз горизонта: fit на завершённой истории + conformal/probUp. */
export function fitGliLiveModel(params: {
  arCols: ReadonlyArray<ReadonlyArray<number | null>>;
  exoCols: ReadonlyArray<ReadonlyArray<number | null>>;
  colIds: readonly string[];
  y: ReadonlyArray<number | null>;
  h: number;
  liveIndex: number;
  evalResult: GliModelEval;
}): GliLiveForecast {
  const lastTrain = params.liveIndex - params.h - 1;
  const trainIndices: number[] = [];
  for (let s = Math.max(0, lastTrain - LIVE_TRAIN_TAIL); s <= lastTrain; s += 1) trainIndices.push(s);
  const cols = [...params.arCols, ...params.exoCols];
  const anchor = resolveGliLiveAnchor(cols, params.liveIndex);
  const fitParams: FitGliRidgeParams = {
    arCols: params.arCols, exogenousCols: params.exoCols, y: params.y,
    trainIndices, horizonDays: params.h, anchorIndex: anchor,
    alpha: selectGliAlphaPurged({ arCols: params.arCols, exogenousCols: params.exoCols, y: params.y, trainIndices, horizonDays: params.h, anchorIndex: anchor }),
    halfLifeDays: GLI_HALF_LIFE_DAYS,
  };
  const model = fitGliTimeDecayedRidge(fitParams);
  const pred = model === null ? null : predictGliRidgeWithShapley(model, fitParams, params.colIds, anchor);
  const pool = params.evalResult.annotated
    .filter((p) => p.t + params.h + 1 <= params.liveIndex && p.residual !== null)
    .map((p) => p.residual as number);
  const effN = Math.max(1, pool.length / (params.h + 1));
  return {
    pointLog: pred?.point ?? null,
    drivers: pred?.drivers ?? [],
    interval: pred !== null && pool.length >= CONFORMAL_MIN_POOL
      ? computeConformalInterval(pred.point, pool, effN) : null,
    probUp: pred !== null && pool.length >= CONFORMAL_MIN_POOL
      ? computeCalibratedProbUp(pred.point, pool, effN) : null,
  };
}

/** 6 причин «Не знаю» в порядке ТЗ §2.5.5. */
export function buildGliAbstainReasons(params: {
  exoCount: number;
  pointLog: number | null;
  probUp: number | null;
  interval: ConformalInterval | null;
  oosPost2022: GliOosMetrics;
  seOos: number | null;
}): GliAbstainReason[] {
  if (params.exoCount === 0) return ["no_admitted_exogenous"];
  if (params.pointLog === null) return ["insufficient_features"];
  const reasons: GliAbstainReason[] = [];
  if (params.oosPost2022.oosCount < GLI_MIN_OOS_POST2022) reasons.push("insufficient_oos");
  if (!params.oosPost2022.gatePassed) reasons.push("oos_gate_failed");
  if (params.probUp !== null && Math.abs(params.probUp - 0.5) < GLI_ABSTAIN_PROB_BAND) reasons.push("prob_band");
  if (params.interval === null
    || Math.abs(params.pointLog) <= GLI_EXCHANGE_HURDLE_LOG + GLI_ABSTAIN_SE_MULT * (params.seOos ?? 0)) {
    reasons.push("below_cost_hurdle");
  }
  return reasons;
}

/** Статус горизонта: любая причина abstain (или нет точки) → neutral_abstain (GL-T17). */
export function gliStatusFromReasons(
  reasons: ReadonlyArray<GliAbstainReason>,
  pointLog: number | null,
): GliDirectionalStatus {
  return reasons.length > 0 || pointLog === null ? "neutral_abstain" : pointLog > 0 ? "above_baseline" : "below_baseline";
}

const statusOf = gliStatusFromReasons;

/** Детерминированное нейтральное условие отмены с ценовым коридором ATR15. */
export function buildGliInvalidationRu(params: {
  lastCloseUsd: number | null;
  atr15LogThreshold: number;
  driverLabelRu: string;
}): string {
  if (params.lastCloseUsd === null || !isVal(params.atr15LogThreshold)) {
    return `Условие отмены наблюдения: уровень закрытия не определён, витрина остаётся в нейтральном режиме наблюдения до появления данных.`;
  }
  const low = Math.round(params.lastCloseUsd * Math.exp(-params.atr15LogThreshold));
  const high = Math.round(params.lastCloseUsd * Math.exp(params.atr15LogThreshold));
  return `Условие отмены наблюдения: при закрытии XAU/USD ниже ${low} или выше ${high} USD `
    + `(порог ATR15) либо при устойчивом развороте ведущего драйвера «${params.driverLabelRu}» `
    + `статистическое преимущество оценки теряется, витрина переходит в нейтральный режим наблюдения.`;
}

/** Сборка прогноза одного горизонта (status, conformal, HAR-RV-X, каналы). */
export function buildGliHorizonForecast(params: {
  h: GliHorizonDays;
  evalResult: GliModelEval;
  candles: GliEnsembleInputs["candles"];
  rawFeatures: GliEnsembleInputs["rawFeatures"];
  arCols: ReadonlyArray<ReadonlyArray<number | null>>;
  exoCols: ReadonlyArray<ReadonlyArray<number | null>>;
  colIds: readonly string[];
  y: ReadonlyArray<number | null>;
  liveIndex: number;
  lastCloseUsd: number | null;
}): GliHorizonForecast {
  const live = fitGliLiveModel({
    arCols: params.arCols, exoCols: params.exoCols, colIds: params.colIds,
    y: params.y, h: params.h, liveIndex: params.liveIndex, evalResult: params.evalResult,
  });
  const vol = buildGliVolatilityForecast({ candles: params.candles, rawFeatures: params.rawFeatures, h: params.h });
  const seOos = live.interval?.seOos ?? null;
  const reasons = buildGliAbstainReasons({
    exoCount: params.exoCols.length,
    pointLog: live.pointLog,
    probUp: live.probUp,
    interval: live.interval,
    oosPost2022: params.evalResult.oosPost2022,
    seOos,
  });
  const expectedMovePct = live.pointLog === null ? null : Math.abs(Math.exp(live.pointLog) - 1) * 100;
  const driverLabelRu = live.drivers[0]?.labelRu ?? "Собственный импульс золота AR(1/5/20/63)";
  return {
    horizonDays: params.h,
    status: statusOf(reasons, live.pointLog),
    abstainReasons: reasons,
    pointLog: live.pointLog,
    p10Log: live.interval?.p10 ?? null,
    // P2 (ревью G2): конформная медиана вместо точечного прогноза.
    p50Log: live.interval?.p50 ?? null,
    p90Log: live.interval?.p90 ?? null,
    probUp: live.probUp,
    seOosLog: seOos,
    expectedMovePct,
    channelCovers: expectedMovePct === null
      ? { bars: false, oms: false, fund: false, exchange: false }
      : evaluateGoldChannelHurdles(expectedMovePct),
    volatility: vol,
    topDrivers: live.drivers.slice(0, 3),
    invalidationRu: buildGliInvalidationRu({
      lastCloseUsd: params.lastCloseUsd,
      atr15LogThreshold: vol.atr15LogThreshold,
      driverLabelRu,
    }),
    oosPost2022: params.evalResult.oosPost2022,
    oosFull: params.evalResult.oosFull,
    selectedAlpha: params.evalResult.selectedAlpha,
  };
}

const SD_FLOOR = 1e-6;
const PEARSON_MIN_PAIRS = 30;

function pearsonOfMaps(a: ReadonlyMap<number, number>, b: ReadonlyMap<number, number>): number {
  const pairs: Array<[number, number]> = [];
  for (const [t, va] of a) {
    const vb = b.get(t);
    if (vb !== undefined) pairs.push([va, vb]);
  }
  if (pairs.length < PEARSON_MIN_PAIRS) return 0;
  const mx = pairs.reduce((acc, p) => acc + p[0], 0) / pairs.length;
  const my = pairs.reduce((acc, p) => acc + p[1], 0) / pairs.length;
  let sxy = 0, sxx = 0, syy = 0;
  for (const [x, y] of pairs) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}

/** Ковариационно-нормированный GLI_t: z_ens = mean(u) / sqrt(max(mean R, 1e-6)). */
export function computeEnsembleGliScore(active: ReadonlyArray<{
  pointLog: number;
  postYhatSd: number;
  postYhatByT: ReadonlyMap<number, number>;
}>): { gliScore: number | null; covarianceNormFactor: number | null } {
  if (active.length === 0) return { gliScore: null, covarianceNormFactor: null };
  const us = active.map((c) => c.pointLog / Math.max(c.postYhatSd, SD_FLOOR));
  let sumR = 0;
  for (let i = 0; i < active.length; i += 1) {
    for (let j = 0; j < active.length; j += 1) {
      sumR += i === j ? 1 : pearsonOfMaps(active[i]!.postYhatByT, active[j]!.postYhatByT);
    }
  }
  const meanR = sumR / (active.length * active.length);
  const zEns = us.reduce((a, v) => a + v, 0) / us.length / Math.sqrt(Math.max(meanR, SD_FLOOR));
  return {
    gliScore: Math.round(100 * Math.tanh(zEns / 1.6) * 10) / 10,
    covarianceNormFactor: meanR,
  };
}

/** Сводка 3 контуров: пустые контуры честно abstain, активные — по горизонту. */
export function buildGliContourSummaries(params: {
  horizons: Record<GliHorizonDays, GliHorizonForecast>;
  evals: Record<GliHorizonDays, GliModelEval>;
}): Record<GliContourId, GliContourSummary> {
  const emptyMetrics: GliOosMetrics = {
    oosCount: 0, effectiveN: 0, oosRmseAr: 0, oosRmseModel: 0, oosRmseRatio: 1,
    dmTStatVsAr: 0, dmPValueOneSided: 1, brierModel: 0, brierClimatology: 0,
    brierSkillScore: 0, directionalHitRate: 0, conformalCoverage80: 0, netReturnAnn: 0,
    gatePassed: false,
  };
  const out = {} as Record<GliContourId, GliContourSummary>;
  for (const contour of GLI_CONTOURS) {
    const admitted = GLI_ADMITTED_EXOGENOUS_BY_CONTOUR[contour];
    if (admitted.length === 0) {
      out[contour] = {
        contour, labelRu: GLI_CONTOUR_LABELS_RU[contour],
        primaryHorizonDays: GLI_CONTOUR_PRIMARY_HORIZON[contour],
        admittedExogenousIds: admitted,
        status: "neutral_abstain", abstainReasons: ["no_admitted_exogenous"],
        pointLog: null, probUp: null, standardizedSignal: null,
        oosPost2022: emptyMetrics, topDrivers: [],
      };
      continue;
    }
    const h = GLI_CONTOUR_PRIMARY_HORIZON[contour];
    const hz = params.horizons[h];
    const sd = params.evals[h].postYhatSd;
    out[contour] = {
      contour, labelRu: GLI_CONTOUR_LABELS_RU[contour],
      primaryHorizonDays: h,
      admittedExogenousIds: admitted,
      status: hz.status,
      abstainReasons: hz.abstainReasons,
      pointLog: hz.pointLog,
      probUp: hz.probUp,
      standardizedSignal: hz.pointLog === null ? null : hz.pointLog / Math.max(sd, SD_FLOOR),
      oosPost2022: hz.oosPost2022,
      topDrivers: hz.topDrivers,
    };
  }
  return out;
}


