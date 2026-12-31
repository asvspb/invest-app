/**
 * @fileoverview GLI Этап G2B: сборка `GliForecastPayload` строго из локальной
 * SQLite (0 HTTP, TD-49 = 0) с vintage-aware WeakMap-кэшем (TTL 5 мин, ключ
 * по оси xauusd и винтажам). Ансамбль — честный список G1 (`ust_slope_10y2y`)
 * поверх Gold-AR(4), срез post_2022, гейт «Не знаю», HAR-RV-X, conformal.
 * docs/ai/spec-gli-stage2.md §3.1.
 */

import type Database from "better-sqlite3";
import { computeCausalLogRet } from "../src/shared/gli-factors";
import { computeCausalRobustZ } from "../src/shared/rmli-transforms";
import {
  evaluateGliModelVsGoldAr,
  computeGliDescriptiveState,
  type GliEnsembleInputs,
  type GliModelEval,
} from "../src/shared/gli-ensemble";
import { buildGliHorizonForecast, buildGliContourSummaries, computeEnsembleGliScore } from "../src/shared/gli-horizons";
import { computeGoldExecutionTargets } from "../src/shared/gli-bench";
import {
  GLI_ADMITTED_CANDIDATES,
  GLI_CONTOURS,
  GLI_DISCLAIMER_G2,
  GLI_GOLD_AR_FACTOR_ID,
  GLI_HORIZONS_G2,
  type GliForecastPayload,
  type GliHorizonDays,
} from "../src/shared/gli-model-types";
import { GLI_CANDIDATE_SPECS, GLI_DISCLAIMER_RU, resolveGliZone } from "../src/shared/gli-types";
import { buildGliCandidateFeatures, readGoldAxis } from "./gli-dataset";

const CACHE_TTL_MS = 5 * 60_000;
const TAIL_Z_WINDOW = 504;

const isVal = (v: number | null | undefined): v is number =>
  v !== null && v !== undefined && Number.isFinite(v);

interface CachedGliForecast { payload: GliForecastPayload; generatedAt: number; key: string }
const cache = new WeakMap<Database.Database, CachedGliForecast>();

/** Счётчик и максимальный available_at винтажей контура GLI — одним запросом. */
function gliVintageStats(db: Database.Database): { count: number; maxAvailableAt: string | null } {
  const ids = GLI_CANDIDATE_SPECS.filter((s) => s.vintage.seriesId !== null)
    .flatMap((s) => [s.vintage.seriesId as string, "cftc_gold_oi", "cftc_gold_prod_net"]);
  const placeholders = ids.map(() => "?").join(",");
  const row = db.prepare(
    `SELECT COUNT(*) AS n, MAX(available_at) AS maxAvail FROM macro_vintage_obs WHERE series_id IN (${placeholders})`,
  ).get(...ids) as { n: number; maxAvail: string | null };
  return { count: row.n, maxAvailableAt: row.maxAvail };
}

function cacheKey(db: Database.Database, axis: ReturnType<typeof readGoldAxis>): string {
  const { count, maxAvailableAt } = gliVintageStats(db);
  const lastGoldDate = axis.length > 0 ? axis[axis.length - 1]!.date : "empty";
  return `${lastGoldDate}:${axis.length}:${count}:${maxAvailableAt ?? "none"}`;
}

/** Инвалидация кэша: после refreshGliVintages / POST /api/rmli/vintage / ?refresh=1. */
export function clearGliForecastCache(db: Database.Database): void {
  cache.delete(db);
}

function assemblePayload(inputs: GliEnsembleInputs, vintagesSynced: boolean): GliForecastPayload {
  const liveIndex = inputs.axisDates.length - 1;
  const closes = inputs.candles.map((c) => c.close);
  const lastCloseUsd = liveIndex >= 0 ? closes[liveIndex] ?? null : null;
  const arCols = [1, 5, 20, 63].map((lag) => computeCausalRobustZ(computeCausalLogRet(closes, lag)));
  const exoCols = GLI_ADMITTED_CANDIDATES.map((id) => computeCausalRobustZ(inputs.rawFeatures[id] ?? []));
  const colIds = [...Array<string>(4).fill(GLI_GOLD_AR_FACTOR_ID), ...GLI_ADMITTED_CANDIDATES.map(String)];
  const evals = {} as Record<GliHorizonDays, GliModelEval>;
  const horizons = {} as GliForecastPayload["horizons"];
  for (const h of GLI_HORIZONS_G2) {
    const y = computeGoldExecutionTargets(inputs.candles, h);
    evals[h] = evaluateGliModelVsGoldAr({ axisDates: inputs.axisDates, closes, arCols, exoCols, h });
    horizons[h] = buildGliHorizonForecast({
      h, evalResult: evals[h], candles: inputs.candles, rawFeatures: inputs.rawFeatures,
      arCols, exoCols, colIds, y, liveIndex, lastCloseUsd,
    });
  }
  const contours = buildGliContourSummaries({ horizons, evals });
  const active = GLI_CONTOURS
    .map((c) => contours[c])
    .filter((c) => c.oosPost2022.gatePassed && c.pointLog !== null)
    .map((c) => ({ pointLog: c.pointLog as number, postYhatSd: evals[c.primaryHorizonDays].postYhatSd, postYhatByT: evals[c.primaryHorizonDays].postYhatByT }));
  const ensemble = computeEnsembleGliScore(active);
  const zone = resolveZoneSafe(ensemble.gliScore);
  const availableCandidates = GLI_CANDIDATE_SPECS.filter((spec) => {
    const col = inputs.rawFeatures[spec.id] ?? [];
    return col.slice(Math.max(0, liveIndex - TAIL_Z_WINDOW), liveIndex + 1).some(isVal);
  }).length;
  return {
    asOf: inputs.axisDates[liveIndex] ?? null,
    lastCloseUsd,
    generatedAt: new Date().toISOString(),
    ensemble: {
      gliScore: ensemble.gliScore, zoneId: zone.id, zoneLabelRu: zone.labelRu,
      activeContourCount: active.length, totalContourCount: 3,
      covarianceNormFactor: ensemble.covarianceNormFactor,
    },
    descriptiveState: computeGliDescriptiveState(inputs, liveIndex),
    contours,
    horizons,
    datasetSummary: {
      goldBarsCount: inputs.axisDates.length,
      availableCandidates,
      totalCandidates: 20,
      vintagesSynced,
      admittedCandidates: GLI_ADMITTED_CANDIDATES,
    },
    disclaimer: `${GLI_DISCLAIMER_RU} ${GLI_DISCLAIMER_G2}`,
  };
}

function resolveZoneSafe(gliScore: number | null) {
  return resolveGliZone(gliScore);
}

function gracefulPayload(): GliForecastPayload {
  const zone = resolveGliZone(null);
  const horizons = {} as GliForecastPayload["horizons"];
  for (const h of GLI_HORIZONS_G2) {
    horizons[h] = {
      horizonDays: h, status: "neutral_abstain", abstainReasons: ["no_admitted_exogenous"],
      pointLog: null, p10Log: null, p50Log: null, p90Log: null, probUp: null, seOosLog: null,
      expectedMovePct: null, channelCovers: { bars: false, oms: false, fund: false, exchange: false },
      volatility: { modelUsed: "har_rv", annualVolForecast: 0, horizonVolLog: 0, atr15LogThreshold: 0,
        bigMoveProb: 0, ratio5to20: 1, regime: "normal", regimeLabelRu: "Нормальный режим волатильности" },
      topDrivers: [], invalidationRu: "Условие отмены наблюдения: данных недостаточно, витрина в нейтральном режиме.",
      oosPost2022: emptyMetrics(), oosFull: emptyMetrics(), selectedAlpha: null,
    };
  }
  const contours = {} as GliForecastPayload["contours"];
  for (const c of GLI_CONTOURS) {
    contours[c] = {
      contour: c, labelRu: "", primaryHorizonDays: 20, admittedExogenousIds: [],
      status: "neutral_abstain", abstainReasons: ["no_admitted_exogenous"], pointLog: null,
      probUp: null, standardizedSignal: null, oosPost2022: emptyMetrics(), topDrivers: [],
    };
  }
  return {
    asOf: null, lastCloseUsd: null, generatedAt: new Date().toISOString(),
    ensemble: { gliScore: null, zoneId: zone.id, zoneLabelRu: zone.labelRu, activeContourCount: 0, totalContourCount: 3, covarianceNormFactor: null },
    descriptiveState: { subindices: emptySubindices(), sovereignPremium: { zScore: null, ewmaStreakBars: 0, warmupComplete: false } },
    contours, horizons,
    datasetSummary: { goldBarsCount: 0, availableCandidates: 0, totalCandidates: 20, vintagesSynced: false, admittedCandidates: GLI_ADMITTED_CANDIDATES },
    disclaimer: `${GLI_DISCLAIMER_RU} ${GLI_DISCLAIMER_G2}`,
  };
}

function emptyMetrics() {
  return { oosCount: 0, effectiveN: 0, oosRmseAr: 0, oosRmseModel: 0, oosRmseRatio: 1, dmTStatVsAr: 0,
    dmPValueOneSided: 1, brierModel: 0, brierClimatology: 0, brierSkillScore: 0, directionalHitRate: 0,
    conformalCoverage80: 0, netReturnAnn: 0, gatePassed: false };
}

function emptySubindices(): GliForecastPayload["descriptiveState"]["subindices"] {
  return {
    dollar_pressure: null, real_yield_pressure: null, liquidity_pulse: null,
    risk_vol_regime: null, physical_sovereign: null, positioning_cot: null,
  };
}

/** Сборка payload с кэшем: холодный старт < 2 с, тёплый кэш — мгновенный ответ. */
export function buildGliForecastPayload(db: Database.Database): GliForecastPayload {
  const axis = readGoldAxis(db);
  if (axis.length === 0) return gracefulPayload();
  const key = cacheKey(db, axis);
  const cached = cache.get(db);
  if (cached && cached.key === key && Date.now() - cached.generatedAt < CACHE_TTL_MS) return cached.payload;
  const { count } = gliVintageStats(db);
  const inputs: GliEnsembleInputs = {
    axisDates: axis.map((c) => c.date),
    candles: axis,
    rawFeatures: buildGliCandidateFeatures(db, axis),
    vintagesSynced: count > 0,
  };
  const payload = assemblePayload(inputs, count > 0);
  cache.set(db, { payload, generatedAt: Date.now(), key });
  return payload;
}

