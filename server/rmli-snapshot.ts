/**
 * @fileoverview Еженедельный аудит-логгер RMLI в Книгу прогнозов (Этап R3A):
 * наблюдения уровней относительного богатства R_m (source="rmli_local", 0 HTTP,
 * TD-49 = 0 — только локальный SQLite) и идемпотентные еженедельные прогнозы
 * source="rmli_v1" (7-дневный cadence + запрет дубля target_date).
 */

import type Database from "better-sqlite3";
import { shouldCreateMarketImpliedSnapshot } from "../src/shared/forecast-calibration";
import { buildRmliForecastDrafts, type RmliForecastDraft } from "../src/shared/rmli-view-model";
import { RMLI_HORIZONS, type RmliHorizonDays } from "../src/shared/rmli-types";
import { buildMasterAxis, buildTargetInputs } from "./rmli-dataset";
import { buildRmliForecastPayload } from "./rmli-forecast";

export const RMLI_SNAPSHOT_SOURCE = "rmli_v1" as const;
const RMLI_OBS_SOURCE = "rmli_local";

/** Идентификаторы наблюдений = метрики Книги прогнозов (§2.2 spec-rmli-stage3). */
const RMLI_OBS_METRICS: ReadonlyArray<{ market: string; metric: string }> = [
  { market: "imoex_tr", metric: "rmli_imoex_tr" },
  { market: "ofz_tr", metric: "rmli_ofz_tr" },
  { market: "cny_rub", metric: "rmli_cny_rub" },
  { market: "xau_rub", metric: "rmli_xau_rub" },
  { market: "corp_credit", metric: "rmli_corp_credit" },
  { market: "export_vs_domestic", metric: "rmli_export_domestic" },
];

export interface RmliSnapshotResult {
  asOf: string;
  horizonDays: RmliHorizonDays;
  observationsUpserted: number;
  createdCount: number;
  skippedCount: number;
  createdMetrics: string[];
}

export function isRmliSnapshotHorizon(value: unknown): value is RmliHorizonDays {
  return (RMLI_HORIZONS as readonly unknown[]).includes(value);
}

function ratioOf(num: number | null | undefined, den: number | null | undefined): number | null {
  return num !== null && num !== undefined && den !== null && den !== undefined
    && Number.isFinite(num) && Number.isFinite(den) && num > 0 && den > 0
    ? num / den
    : null;
}

/**
 * Уровни относительного богатства R_m(asOf) — строго согласованы с
 * src/shared/rmli-targets.ts: log(R(t+h)/R(t)) === y_{t,h}.
 * TD-75 закрыт: cny_rub включает накопленный carry RUSFARCNY (множитель
 * carry[t]/100 сокращается в отношении R(t+h)/R(t), инвариант RM-T27).
 */
export function computeRmliBaselines(db: Database.Database): { asOf: string; baselines: Record<string, number> } {
  const axis = buildMasterAxis(db);
  const asOf = axis.at(-1) ?? "";
  if (asOf === "") return { asOf, baselines: {} };
  const t = axis.length - 1;
  const input = buildTargetInputs(db, axis);
  const baselines: Record<string, number> = {};
  const put = (market: string, value: number | null): void => {
    if (value !== null && Number.isFinite(value) && value > 0) baselines[market] = value;
  };
  const carry = input.cnyCarryIndex?.[t];
  const carryFactor = carry !== null && carry !== undefined && Number.isFinite(carry) && carry > 0
    ? carry / 100
    : 1;
  const cnyBaseline = ratioOf(input.cnyRub[t], input.cashTr[t]);
  put("imoex_tr", ratioOf(input.mcftr[t], input.cashTr[t]));
  put("ofz_tr", ratioOf(input.ofzTr[t], input.cashTr[t]));
  put("cny_rub", cnyBaseline === null ? null : cnyBaseline * carryFactor);
  put("xau_rub", ratioOf(input.goldRub[t], input.cashTr[t]));
  put("corp_credit", ratioOf(input.corpTr[t], input.ofz3yTr[t]));
  put("export_vs_domestic", input.exportDomestic?.[t] ?? null);
  return { asOf, baselines };
}

/** Ежедневные наблюдения R_m для будущего скоринга scoreForecast (upsert). */
export function captureRmliObservations(
  db: Database.Database,
  asOf: string,
  baselines: Record<string, number>,
): number {
  if (asOf === "") return 0;
  const upsert = db.prepare(
    `INSERT INTO observations (metric, as_of_date, value, source) VALUES (?, ?, ?, '${RMLI_OBS_SOURCE}')
     ON CONFLICT(metric, as_of_date, source) DO UPDATE SET value = excluded.value`,
  );
  let upserted = 0;
  for (const { market, metric } of RMLI_OBS_METRICS) {
    const value = baselines[market];
    if (value === undefined) continue;
    upsert.run(metric, asOf, Math.round(value * 10_000) / 10_000);
    upserted += 1;
  }
  return upserted;
}

function forecastExists(db: Database.Database, draft: RmliForecastDraft, nowIso: string): boolean {
  const last = db.prepare(
    "SELECT MAX(made_at) AS last FROM forecasts WHERE source = ? AND metric = ? AND author = ?",
  ).get(RMLI_SNAPSHOT_SOURCE, draft.metric, draft.author) as { last: string | null };
  const targetDates = (db.prepare(
    "SELECT target_date FROM forecasts WHERE source = ? AND metric = ? AND author = ?",
  ).all(RMLI_SNAPSHOT_SOURCE, draft.metric, draft.author) as Array<{ target_date: string }>)
    .map((r) => r.target_date);
  return !shouldCreateMarketImpliedSnapshot(last.last, nowIso, targetDates, draft.target_date);
}

function insertDraft(db: Database.Database, draft: RmliForecastDraft): void {
  db.prepare(
    `INSERT INTO forecasts
     (metric, source, author, target_date, predicted_value, direction, probability, made_at, horizon_days, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    draft.metric, draft.source, draft.author, draft.target_date, draft.predicted_value,
    draft.direction, draft.probability, draft.made_at, draft.horizon_days, draft.notes,
  );
}

/**
 * Недельный идемпотентный снапшот прогнозов RMLI: наблюдения R_m обновляются
 * при каждом вызове, вставка прогнозов — одной транзакцией.
 */
export function captureRmliForecastSnapshot(
  db: Database.Database,
  horizonDays: RmliHorizonDays = 63,
  nowIso: string = new Date().toISOString(),
): RmliSnapshotResult {
  const { asOf, baselines } = computeRmliBaselines(db);
  const observationsUpserted = captureRmliObservations(db, asOf, baselines);
  const drafts = asOf === "" ? [] : buildRmliForecastDrafts({
    payload: buildRmliForecastPayload(db),
    horizon: horizonDays,
    baselines,
    madeAtIso: nowIso,
  });
  const createdMetrics: string[] = [];
  let createdCount = 0;
  let skippedCount = 0;
  db.transaction(() => {
    for (const draft of drafts) {
      if (forecastExists(db, draft, nowIso)) {
        skippedCount += 1;
        continue;
      }
      insertDraft(db, draft);
      createdCount += 1;
      createdMetrics.push(draft.metric);
    }
  })();
  return { asOf, horizonDays, observationsUpserted, createdCount, skippedCount, createdMetrics };
}
