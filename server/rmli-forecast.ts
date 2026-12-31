/**
 * @fileoverview Серверная сборка RmliForecastPayload (Этап R2B): строго
 * локальный SQLite (0 HTTP, 0 записей в chart_candles_daily — TD-49),
 * vintage-aware кэш (WeakMap по инстансу БД, TTL 5 мин, ключ включает
 * счётчик и максимум available_at винтажей — авто-инвалидация при записи).
 */

import type Database from "better-sqlite3";
import {
  computeMacroState,
  buildRmliFeatureColumns,
} from "../src/shared/rmli-macro-state";
import { buildMarketForecast, evaluateMarketHorizonModel } from "../src/shared/rmli-calibration";
import {
  RMLI_DIAGNOSTIC_TARGET_ID,
  RMLI_HORIZONS,
  RMLI_MARKETS,
  RMLI_DISCLAIMER_RU,
  type RmliCoreFactorId,
  type RmliHorizonDays,
} from "../src/shared/rmli-types";
import type { MacroPassportRmli } from "../src/shared/macro-passport";
import type { RmliForecastPayload, RmliMarketForecast, RmliTxMarketId } from "../src/shared/rmli-model-types";
import { buildRawFactorMap, buildMasterAxis, buildTargetInputs } from "./rmli-dataset";
import { computeForwardExcessTargets } from "../src/shared/rmli-targets";

const CACHE_TTL_MS = 5 * 60_000;
const FALLBACK_AS_OF = "1970-01-01";

interface CachedForecast {
  key: string;
  generatedAtMs: number;
  payload: RmliForecastPayload;
}

/** Отдельный кэш на инстанс БД: изолирует :memory: БД разных тестов. */
const forecastCache = new WeakMap<Database.Database, CachedForecast>();

/** Сброс кэша прогноза (вызывается после успешного POST /api/rmli/vintage). */
export function clearRmliForecastCache(db: Database.Database): void {
  forecastCache.delete(db);
}

function vintageStats(db: Database.Database): { count: number; maxAvailableAt: string } {
  const row = db
    .prepare("SELECT COUNT(*) AS count, MAX(available_at) AS maxAvailableAt FROM macro_vintage_obs")
    .get() as { count: number; maxAvailableAt: string | null };
  return { count: row.count, maxAvailableAt: row.maxAvailableAt ?? "" };
}

function cacheKey(db: Database.Database, axis: readonly string[]): string {
  const { count, maxAvailableAt } = vintageStats(db);
  return `${axis.at(-1) ?? ""}:${axis.length}:${count}:${maxAvailableAt}`;
}

function forecastOneMarket(
  featureCols: ReturnType<typeof buildRmliFeatureColumns>,
  y: ReadonlyArray<number | null>,
  axis: readonly string[],
  horizonDays: RmliHorizonDays,
  market: RmliTxMarketId,
): RmliMarketForecast {
  const evalParams = { featureCols, y, axisDates: axis, horizonDays, market };
  const evaluation = evaluateMarketHorizonModel(evalParams);
  return buildMarketForecast({ ...evalParams, evaluation });
}

function buildHorizons(
  db: Database.Database,
  axis: readonly string[],
  featureCols: ReturnType<typeof buildRmliFeatureColumns>,
): Record<RmliHorizonDays, RmliMarketForecast[]> {
  const input = buildTargetInputs(db, axis);
  const horizons = { 21: [] as RmliMarketForecast[], 63: [] as RmliMarketForecast[], 126: [] as RmliMarketForecast[] };
  for (const horizon of RMLI_HORIZONS) {
    const targets = computeForwardExcessTargets(input, horizon).targets;
    for (const market of [...RMLI_MARKETS, RMLI_DIAGNOSTIC_TARGET_ID]) {
      horizons[horizon].push(forecastOneMarket(featureCols, targets[market] ?? [], axis, horizon, market));
    }
  }
  return horizons;
}

function countAvailableFactors(rawFactors: Record<RmliCoreFactorId, ReadonlyArray<number | null>>): number {
  return Object.values(rawFactors).filter((series) => series.some((v) => v !== null && Number.isFinite(v))).length;
}

function buildPayload(db: Database.Database, axis: readonly string[]): RmliForecastPayload {
  const rawFactors = buildRawFactorMap(db, axis);
  const featureCols = buildRmliFeatureColumns(rawFactors, axis);
  return {
    asOf: axis.at(-1) ?? FALLBACK_AS_OF,
    generatedAt: new Date().toISOString(),
    macroState: computeMacroState(rawFactors, axis),
    horizons: buildHorizons(db, axis, featureCols),
    datasetSummary: {
      availableFactors: countAvailableFactors(rawFactors),
      totalFactors: Object.keys(rawFactors).length,
      vintageSeeded: vintageStats(db).count > 0,
    },
    disclaimer: RMLI_DISCLAIMER_RU,
  };
}

/**
 * GET /api/rmli/forecast: 200 и на пустой БД (все рынки честно abstain),
 * 0 NaN/Infinity, авто-инвалидация при любой записи в macro_vintage_obs.
 */
export function buildRmliForecastPayload(db: Database.Database): RmliForecastPayload {
  const axis = buildMasterAxis(db);
  const key = cacheKey(db, axis);
  const hit = forecastCache.get(db);
  if (hit !== undefined && hit.key === key && Date.now() - hit.generatedAtMs < CACHE_TTL_MS) {
    return hit.payload;
  }
  const payload = buildPayload(db, axis);
  forecastCache.set(db, { key, generatedAtMs: Date.now(), payload });
  return payload;
}

/** G4: read-only peek кэша — возвращает payload при тёплом кэше, иначе null,
 *  без запуска вычислений (0 мс; мост XAU/RUB по умолчанию не триггерит холодный RMLI). */
export function peekRmliForecastCache(db: Database.Database): RmliForecastPayload | null {
  const axis = buildMasterAxis(db);
  const key = cacheKey(db, axis);
  const hit = forecastCache.get(db);
  return hit !== undefined && hit.key === key && Date.now() - hit.generatedAtMs < CACHE_TTL_MS
    ? hit.payload
    : null;
}

/** Горизонт блока паспорта: 63 (3 мес.) — центральный из RMLI_HORIZONS. */
const PASSPORT_HORIZON: RmliHorizonDays = 63;

function statusMapOf(payload: RmliForecastPayload): MacroPassportRmli["horizon63Status"] {
  const forecasts = payload.horizons[PASSPORT_HORIZON] ?? [];
  const out: MacroPassportRmli["horizon63Status"] = {};
  for (const market of RMLI_MARKETS) {
    const f = forecasts.find((row) => row.market === market);
    out[market] = f?.status ?? "abstain";
  }
  return out;
}

/** Блок rmli для MacroPassport v2 (0 HTTP, кэшированный payload). */
export function buildRmliPassportBlock(db: Database.Database): MacroPassportRmli {
  const payload = buildRmliForecastPayload(db);
  return {
    asOf: payload.asOf,
    rmliScore: payload.macroState.rmliScore,
    regimeLabelRu: payload.macroState.regimeLabelRu,
    activeFactors: payload.macroState.activeFactors,
    totalFactors: payload.macroState.totalFactors,
    vintageSeeded: payload.datasetSummary.vintageSeeded,
    horizon63Status: statusMapOf(payload),
  };
}
