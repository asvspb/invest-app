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
import { buildGliForecastDraft, type GliDraftForecast } from "../src/shared/gli-view-model";
import { buildGliForecastPayload } from "./gli-forecast";
import { readGoldAxis } from "./gli-dataset";
import { nearestObservation, scoreForecast } from "./score";
import type { Forecast, ForecastScore, Observation } from "../src/shared/types";

const STALE_GOLD_AXIS_DAYS = 7;
const OBS_TAIL_BARS = 120;
const AUDIT_LIMIT = 5;

export interface GliSnapshotResult {
  asOf: string | null;
  horizonDays: number;
  observationsUpserted: number;
  created: boolean;
  targetDate: string | null;
  reason?: string;
}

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

interface ForecastRow {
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
  payloadOverride?: Parameters<typeof buildGliForecastPayload>[0] extends never ? never : ReturnType<typeof buildGliForecastPayload>,
): GliSnapshotResult {
  const observationsUpserted = captureGliObservations(db);
  const payload = payloadOverride ?? buildGliForecastPayload(db);
  const asOf = payload.asOf;
  const base: GliSnapshotResult = { asOf, horizonDays, observationsUpserted, created: false, targetDate: null };
  if (asOf === null || Math.abs(diffCalendarDays(nowIso.slice(0, 10), asOf)) > STALE_GOLD_AXIS_DAYS) {
    return { ...base, reason: "stale_gold_axis" };
  }
  const allowed = [1, 5, 20, 63] as const;
  const horizon = (allowed as readonly number[]).includes(horizonDays) ? (horizonDays as 1 | 5 | 20 | 63) : 20;
  const draft = buildGliForecastDraft({ payload, horizon, madeAtIso: nowIso });
  if (draft === null) return { ...base, reason: "draft_unavailable" };
  const author = `gli:h${horizonDays}`;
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
  return { asOf, horizonDays, observationsUpserted, created: true, targetDate: draft.targetDate };
}

export interface GliBookAuditPayload {
  asOf: string;
  summaries: SourceScoreSummary[];
  polymarketGold: Array<{ author: string; targetDate: string; probability: number | null; notes: string | null }>;
  gliRecent: Array<{ author: string; targetDate: string; predictedValue: number; direction: string | null; probability: number | null }>;
}

const isPolymarketGold = (r: ForecastRow): boolean =>
  r.source === "polymarket"
  && (r.author !== null && /gold/i.test(r.author) || (r.notes !== null && /gold/i.test(r.notes)));

/** Аудит Книги: сводка по источникам золота + открытые контракты Polymarket/WGC. */
export function buildGliBookComparison(db: Database.Database): GliBookAuditPayload {
  const rows = db.prepare(
    `SELECT metric, source, author, target_date, predicted_value, direction, probability, made_at, horizon_days, notes
     FROM forecasts WHERE metric IN ('xauusd', 'gold', 'gold_rub') OR source IN ('gli_v1', 'polymarket', 'wgc')
     ORDER BY made_at DESC`,
  ).all() as ForecastRow[];
  const obs = db.prepare("SELECT * FROM observations WHERE metric = 'xauusd' ORDER BY as_of_date").all() as Observation[];
  const scored = rows.map((r) => {
    const forecast = rowToForecast(r);
    const baseline = nearestObservation(obs, forecast.made_at.slice(0, 10));
    const actual = nearestObservation(obs, forecast.target_date);
    const score: ForecastScore = scoreForecast(forecast, actual?.value ?? null, baseline?.value ?? null);
    return { forecast, score };
  });
  const summaries = summarizeScoresBySource(scored).filter((s) =>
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
