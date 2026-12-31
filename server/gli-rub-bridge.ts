/**
 * @fileoverview GLI Этап G4: серверный сборщик `GliRubBridgePayload` из SQLite
 * (0 внешних HTTP, TD-49 = 0). FX RMLI по умолчанию — read-only peek кэша
 * (0 мс); `includeRmli` запускает холодный `buildRmliForecastPayload` (~19.6 с).
 * docs/ai/spec-gli-stage4.md §2.3.
 */

import type Database from "better-sqlite3";
import {
  buildGliRubBridge,
  computeFxAnnualVol,
  type GliRubBridgePayload,
} from "../src/shared/gli-rub-bridge";
import { buildGliForecastPayload } from "./gli-forecast";
import { buildRmliForecastPayload, peekRmliForecastCache } from "./rmli-forecast";
import {
  mergeUsdRubMaps,
} from "./rmli-dataset";
import { readCandleMap, readCbrFxMap, readMarketHistoryMap } from "./rmli-series";

const FX_VOL_WINDOW = 60;

type SeriesMap = Map<string, number>;

/** USD/RUB ряд: свечи ЦБ merged с кэш-курсами (переиспользование rmli-dataset). */
function readUsdRubSeries(db: Database.Database): SeriesMap {
  return mergeUsdRubMaps(readCandleMap(db, "USDRUB.CBR"), readCbrFxMap(db, "USD"));
}

/** Последняя точка ряда (даты по возрастанию): { asOf, value } или null. */
function lastPoint(series: SeriesMap): { asOf: string; value: number } | null {
  let best: { asOf: string; value: number } | null = null;
  for (const [date, value] of series) {
    if (Number.isFinite(value) && (best === null || date > best.asOf)) best = { asOf: date, value };
  }
  return best;
}

/** Последнее положительное значение ряда (ЦБ Au, ₽/г) или null. */
function lastPositive(series: SeriesMap): number | null {
  let best: { asOf: string; value: number } | null = null;
  for (const [date, value] of series) {
    if (Number.isFinite(value) && value > 0 && (best === null || date > best.asOf)) {
      best = { asOf: date, value };
    }
  }
  return best?.value ?? null;
}

/** Сборка `GliRubBridgePayload` строго из SQLite; FX RMLI — peek или холодный расчёт. */
export function buildGliRubBridgePayload(
  db: Database.Database,
  opts?: { includeRmli?: boolean },
): GliRubBridgePayload {
  const gli = buildGliForecastPayload(db);
  const rmli = opts?.includeRmli === true ? buildRmliForecastPayload(db) : peekRmliForecastCache(db);

  const usdRubSeries = readUsdRubSeries(db);
  const usdRubLast = lastPoint(usdRubSeries);
  const sortedSpots = [...usdRubSeries.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, value]) => value);
  const fxAnnualVol60d = computeFxAnnualVol(sortedSpots, FX_VOL_WINDOW);
  const cbrGoldRubPerGram = lastPositive(readMarketHistoryMap(db, "gold"));

  // Record<GliHorizonDays, …> → плоский массив для чистого моста.
  const gliHorizons = (Object.values(gli.horizons) as Array<{
    horizonDays: number; status: string; pointLog: number | null;
    p10Log: number | null; p90Log: number | null;
  }>).map((h) => ({
    horizonDays: h.horizonDays, status: h.status,
    pointLog: h.pointLog, p10Log: h.p10Log, p90Log: h.p90Log,
  }));
  const rmliHorizons = rmli === null ? null : (Object.values(rmli.horizons) as unknown as Array<{
    horizonDays: number; market: string; status: string; pointExcessLog: number | null;
  }>).flatMap((f) => f.market === "cny_rub"
    ? [{ horizonDays: f.horizonDays, market: f.market, status: f.status, pointExcessLog: f.pointExcessLog }]
    : []);

  return buildGliRubBridge({
    gli: { asOf: gli.asOf, lastCloseUsd: gli.lastCloseUsd, horizons: gliHorizons },
    rmli: rmliHorizons === null || rmli === null ? null : { asOf: rmli.asOf, horizons: rmliHorizons },
    usdRubSpot: usdRubLast?.value ?? null,
    usdRubAsOf: usdRubLast?.asOf ?? null,
    cbrGoldRubPerGram,
    fxAnnualVol60d,
  });
}
