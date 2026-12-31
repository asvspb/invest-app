/**
 * @fileoverview GLI Этап G3: еженедельный снимок `gli_v1` в Книгу прогнозов и
 * аудит против Polymarket/WGC. Строго локальный SQLite (0 HTTP, 0 записей в
 * chart_candles_daily — TD-49). Подкачка хвоста xauusd в observations
 * (source="gli_local") гарантирует наличие baseline/actual для scoreForecast.
 * docs/ai/spec-gli-stage3.md §2.3.
 */

import type Database from "better-sqlite3";
import { diffCalendarDays } from "../src/shared/rmli-transforms";
import {
  shouldCreateMarketImpliedSnapshot,
  summarizeScoresBySource,
  type SourceScoreSummary,
} from "../src/shared/forecast-calibration";
import {
  buildGliForecastDraft,
  type GliBookAuditPayload,
  type GliSnapshotResult,
} from "../src/shared/gli-view-model";
import { buildGliForecastPayload } from "./gli-forecast";
import type { GliForecastPayload } from "../src/shared/gli-model-types";
import { readGoldAxis } from "./gli-dataset";
import { nearestObservation, scoreForecast } from "./score";
import { lookupEventResolution } from "./polymarket-resolve";
import type { Forecast, ForecastScore, Observation } from "../src/shared/types";

const STALE_GOLD_AXIS_DAYS = 7;
const OBS_TAIL_BARS = 120;
const AUDIT_LIMIT = 5;

/** Подкачка хвоста xauusd в observations (source="gli_local"), одна транзакция. */
export function captureGliObservations(db: Database.Database, tailBars = OBS_TAIL_BARS): number {
  const axis = readGoldAxis(db).slice(-tailBars);
  const upsert = db.prepare(
    `INSERT INTO observations (metric, as_of_date, value, source) VALUES ('xauusd', ?, ?, 'gli_local')
     ON CONFLICT(metric, as_of_date, source) DO UPDATE SET value = excluded.value`,
  );
  let count = 0;
  db.transaction(() => {
    for (const c of axis) {
      upsert.run(c.date, Math.round(c.close * 100) / 100);
      count += 1;
    }
  })();
  return count;
}

export interface ForecastRow {
  metric: string;
  source: string;
  author: string | null;
  target_date: string;
  predicted_value: number;
  direction: string | null;
  probability: number | null;
  made_at: string;
  horizon_days: number;
  notes: string | null;
}

const rowToForecast = (r: ForecastRow): Forecast => ({
  id: 0,
  metric: r.metric,
  source: r.source,
  author: r.author,
  target_date: r.target_date,
  predicted_value: r.predicted_value,
  direction: r.direction as Forecast["direction"],
  probability: r.probability,
  made_at: r.made_at,
  horizon_days: r.horizon_days,
  notes: r.notes,
});

/** Еженедельный снимок gli_v1: observations + защита свежести + идемпотентность. */
export function captureGliForecastSnapshot(
  db: Database.Database,
  horizonDays = 20,
  nowIso = new Date().toISOString(),
  payloadOverride?: GliForecastPayload,
): GliSnapshotResult {
  const observationsUpserted = captureGliObservations(db);
  const payload = payloadOverride ?? buildGliForecastPayload(db);
  const asOf = payload.asOf;
  // Нормализация горизонта: недопустимый откатывается к 20 (HTTP-слой валидирует 400).
  const allowed = [1, 5, 20, 63] as const;
  const horizon = (allowed as readonly number[]).includes(horizonDays) ? (horizonDays as 1 | 5 | 20 | 63) : 20;
  const base: GliSnapshotResult = { asOf, horizonDays: horizon, observationsUpserted, created: false, targetDate: null };
  if (asOf === null || Math.abs(diffCalendarDays(nowIso.slice(0, 10), asOf)) > STALE_GOLD_AXIS_DAYS) {
    return { ...base, reason: "stale_gold_axis" };
  }
  const draft = buildGliForecastDraft({ payload, horizon, madeAtIso: nowIso });
  if (draft === null) return { ...base, reason: "draft_unavailable" };
  // P2 (ревью G3): author/base/ответ — строго по нормализованному horizon.
  const author = `gli:h${horizon}`;
  const last = db.prepare(
    "SELECT MAX(made_at) AS lastMade FROM forecasts WHERE source = 'gli_v1' AND author = ?",
  ).get(author) as { lastMade: string | null };
  const targets = db.prepare(
    "SELECT target_date FROM forecasts WHERE source = 'gli_v1' AND author = ?",
  ).all(author).map((r) => (r as { target_date: string }).target_date);
  if (!shouldCreateMarketImpliedSnapshot(last.lastMade, nowIso, targets, draft.targetDate)) {
    return { ...base, targetDate: null };
  }
  db.prepare(
    `INSERT INTO forecasts (metric, source, author, target_date, predicted_value, direction, probability, made_at, horizon_days, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(draft.metric, draft.source, draft.author, draft.targetDate, draft.predictedValue,
    draft.direction, draft.probability, draft.madeAtIso, draft.horizonDays, draft.notes);
  return { asOf, horizonDays: horizon, observationsUpserted, created: true, targetDate: draft.targetDate };
}

export const isPolymarketGold = (r: ForecastRow): boolean =>
  r.source === "polymarket"
  && (r.author !== null && /gold/i.test(r.author) || (r.notes !== null && /gold/i.test(r.notes)));

const GOLD_METRICS = new Set(["xauusd", "gold", "gold_rub"]);

/** Аудит Книги: сводка по источникам золота + открытые контракты Polymarket/WGC.
 *  P1-1 (ревью G3): скоринг строго по золотым рядам — Polymarket-контракты
 *  фильтруются isPolymarketGold ДО сводки; metric='event' не сравнивается с
 *  ценой (Brier-only при резолве, как в forecastRoutes); observations выбираются
 *  по метрике контракта (xauusd/gold/gold_rub), без смешивания шкал. */
export function buildGliBookComparison(db: Database.Database): GliBookAuditPayload {
  const rows = db.prepare(
    `SELECT metric, source, author, target_date, predicted_value, direction, probability, made_at, horizon_days, notes
     FROM forecasts WHERE metric IN ('xauusd', 'gold', 'gold_rub') OR source IN ('gli_v1', 'polymarket', 'wgc')
     ORDER BY made_at DESC`,
  ).all() as ForecastRow[];
  const bookRows = rows.filter((r) => r.source !== "polymarket" || isPolymarketGold(r));
  const obsByMetric = new Map<string, Observation[]>();
  for (const metric of GOLD_METRICS) {
    obsByMetric.set(metric, db.prepare(
      "SELECT * FROM observations WHERE metric = ? ORDER BY as_of_date",
    ).all(metric) as Observation[]);
  }
  const scored = bookRows.map((r) => {
    const forecast = rowToForecast(r);
    if (forecast.metric === "event") {
      // G4: event-контракты — исход 0|1 из observations (event_res:), без цен.
      const outcome = forecast.author !== null
        ? lookupEventResolution(db, forecast.author, forecast.target_date)
        : null;
      return { forecast, score: scoreForecast(forecast, outcome, null) };
    }
    const series = obsByMetric.get(forecast.metric) ?? [];
    const baseline = nearestObservation(series, forecast.made_at.slice(0, 10));
    const actual = nearestObservation(series, forecast.target_date);
    const score: ForecastScore = scoreForecast(forecast, actual?.value ?? null, baseline?.value ?? null);
    return { forecast, score };
  });
  const summaries: SourceScoreSummary[] = summarizeScoresBySource(scored).filter((s) =>
    ["gli_v1", "polymarket", "wgc"].includes(s.source));
  return {
    asOf: new Date().toISOString(),
    summaries,
    polymarketGold: rows.filter(isPolymarketGold).slice(0, AUDIT_LIMIT).map((r) => ({
      author: r.author ?? "", targetDate: r.target_date, probability: r.probability, notes: r.notes,
    })),
    gliRecent: rows.filter((r) => r.source === "gli_v1").slice(0, AUDIT_LIMIT).map((r) => ({
      author: r.author ?? "", targetDate: r.target_date,
      predictedValue: r.predicted_value, direction: r.direction, probability: r.probability,
    })),
  };
}
