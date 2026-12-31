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
  emptyGliOosMetrics,
  GLI_ADMITTED_CANDIDATES,
  GLI_ADMITTED_EXOGENOUS_BY_CONTOUR,
  GLI_CONTOUR_PRIMARY_HORIZON,
  GLI_CONTOURS,
  GLI_DISCLAIMER_G2,
  GLI_GOLD_AR_FACTOR_ID,
  GLI_HORIZONS_G2,
  type GliForecastPayload,
  type GliHorizonDays,
} from "../src/shared/gli-model-types";
import { GLI_CANDIDATE_SPECS, GLI_CONTOUR_LABELS_RU, GLI_DISCLAIMER_RU, resolveGliZone } from "../src/shared/gli-types";
import { buildGliCandidateFeaturesCached, clearGliDatasetCaches, gliDatasetStateKey, readGoldAxis } from "./gli-dataset";
import { GLI_VINTAGE_SERIES_IDS } from "./gli-fred-cftc"; // P2-1: без цикла через rmli-routes

const CACHE_TTL_MS = 5 * 60_000;
const TAIL_Z_WINDOW = 504;

const isVal = (v: number | null | undefined): v is number =>
  v !== null && v !== undefined && Number.isFinite(v);

interface CachedGliForecast { payload: GliForecastPayload; generatedAt: number; key: string }
const cache = new WeakMap<Database.Database, CachedGliForecast>();

/** Состояние БД для ключа кэша: §3.1 — COUNT(*), MAX(available_at) по всем рядам
 *  macro_vintage_obs + ось xauusd по дешёвым агрегатам (без чтения свечей). */
/** GLI-винтажи синхронизированы (счётчик по 17 рядам контура GLI). */
function gliVintagesSynced(db: Database.Database): boolean {
  const placeholders = GLI_VINTAGE_SERIES_IDS.map(() => "?").join(",");
  const row = db.prepare(
    `SELECT COUNT(*) AS n FROM macro_vintage_obs WHERE series_id IN (${placeholders})`,
  ).get(...GLI_VINTAGE_SERIES_IDS) as { n: number };
  return row.n > 0;
}

/** Инвалидация кэша: после refreshGliVintages / POST /api/rmli/vintage / ?refresh=1. */
export function clearGliForecastCache(db: Database.Database): void {
  cache.delete(db);
  clearGliDatasetCaches(db); // P2-6: features/status кэши сбрасываются синхронно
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
  // Резерв 1 (ревью G2): Z-колонки волатильности считаются один раз на пейлоад.
  const volZ = {
    zvix: computeCausalRobustZ(inputs.rawFeatures.vix_level ?? []),
    zmove: computeCausalRobustZ(inputs.rawFeatures.ust10_vol20_move_proxy ?? []),
  };
  for (const h of GLI_HORIZONS_G2) {
    const y = computeGoldExecutionTargets(inputs.candles, h);
    evals[h] = evaluateGliModelVsGoldAr({ axisDates: inputs.axisDates, candles: inputs.candles, arCols, exoCols, h });
    horizons[h] = buildGliHorizonForecast({
      h, evalResult: evals[h], candles: inputs.candles, rawFeatures: inputs.rawFeatures, volZ,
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
      oosPost2022: emptyGliOosMetrics(), oosFull: emptyGliOosMetrics(), selectedAlpha: null,
    };
  }
  const contours = {} as GliForecastPayload["contours"];
  for (const c of GLI_CONTOURS) {
    contours[c] = {
      contour: c, labelRu: GLI_CONTOUR_LABELS_RU[c],
      primaryHorizonDays: GLI_CONTOUR_PRIMARY_HORIZON[c],
      admittedExogenousIds: GLI_ADMITTED_EXOGENOUS_BY_CONTOUR[c],
      // P2-7: на пустой БД у macro_long есть допущенный фактор, но нет данных —
      // причина честно insufficient_features, а не no_admitted_exogenous.
      status: "neutral_abstain",
      abstainReasons: GLI_ADMITTED_EXOGENOUS_BY_CONTOUR[c].length > 0 ? ["insufficient_features"] : ["no_admitted_exogenous"],
      pointLog: null,
      probUp: null, standardizedSignal: null, oosPost2022: emptyGliOosMetrics(), topDrivers: [],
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

function emptySubindices(): GliForecastPayload["descriptiveState"]["subindices"] {
  return {
    dollar_pressure: null, real_yield_pressure: null, liquidity_pulse: null,
    risk_vol_regime: null, physical_sovereign: null, positioning_cot: null,
  };
}

/** Сборка payload с кэшем: холодный старт < 2 с, тёплый кэш — мгновенный ответ. */
export function buildGliForecastPayload(db: Database.Database): GliForecastPayload {
  const key = gliDatasetStateKey(db);
  const cached = cache.get(db);
  if (cached && cached.key === key && Date.now() - cached.generatedAt < CACHE_TTL_MS) return cached.payload;
  const axis = readGoldAxis(db);
  if (axis.length === 0) return gracefulPayload();
  const synced = gliVintagesSynced(db);
  const inputs: GliEnsembleInputs = {
    axisDates: axis.map((c) => c.date),
    candles: axis,
    rawFeatures: buildGliCandidateFeaturesCached(db, axis),
    vintagesSynced: synced,
  };
  const payload = assemblePayload(inputs, synced);
  cache.set(db, { payload, generatedAt: Date.now(), key });
  return payload;
}

