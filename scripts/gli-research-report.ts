/**
 * @fileoverview Исследовательский CLI GLI (Этапы G1B + G2B): рейтинг 20 кандидатов
 * золота против Gold-AR (Purged Walk-Forward, Diebold–Mariano + BY-FDR) с
 * раздельными срезами IC/HAC (full / post_2022), корреляции 6 субиндексов,
 * точность HAR-RV и режим `--models` — сводка ансамбля, 3 контура, 4 горизонта.
 * Запуск: `npx tsx scripts/gli-research-report.ts [--sync] [--full] [--models]`.
 */

import Database from "better-sqlite3";
import fs from "node:fs";
import { computeCausalRobustZ } from "../src/shared/rmli-transforms";
import { computeHacRegressionStat } from "../src/shared/rmli-stats";
import {
  computeGoldExecutionTargets,
  evaluateCandidateVsGoldAr,
  finalizeGliCandidateRanking,
} from "../src/shared/gli-bench";
import { computeGoldHarVolatility, computeHarAnnualForecast } from "../src/shared/gli-factors";
import {
  GLI_CANDIDATE_SPECS,
  GLI_HORIZONS,
  GLI_POST_2022_START,
  GLI_SUBINDICES,
  GLI_SUBINDEX_LABELS_RU,
  type GliCandidateId,
  type GliSubindexId,
} from "../src/shared/gli-types";
import type { GliForecastPayload } from "../src/shared/gli-model-types";
import { buildGliCandidateFeatures, readGoldAxis } from "../server/gli-dataset";
import { buildGliForecastPayload } from "../server/gli-forecast";
import { refreshGliVintages } from "../server/gli-fred-cftc";

const DB_PATH = "data/invest.db";
const HAR_HORIZONS = [5, 20] as const;

function parseArgs(argv: readonly string[]): { sync: boolean; full: boolean; models: boolean } {
  return { sync: argv.includes("--sync"), full: argv.includes("--full"), models: argv.includes("--models") };
}

function openDb(sync: boolean): Database.Database {
  if (!fs.existsSync(DB_PATH)) throw new Error(`не найден ${DB_PATH}`);
  return new Database(DB_PATH, { readonly: !sync });
}

type OmitRow = Omit<ReturnType<typeof finalizeGliCandidateRanking>[number], "byFdrQ" | "beatsGoldAr">;

/** Таблица 1: рейтинг кандидатов по 4 горизонтам × full/post_2022 (IC/HAC — по срезу). */
function buildRankingRows(
  db: Database.Database,
): ReturnType<typeof finalizeGliCandidateRanking> {
  const axis = readGoldAxis(db);
  const axisDates = axis.map((c) => c.date);
  const features = buildGliCandidateFeatures(db, axis);
  const rows: OmitRow[] = [];
  for (const spec of GLI_CANDIDATE_SPECS) {
    const candidate = features[spec.id] ?? [];
    for (const h of GLI_HORIZONS) {
      const targets = computeGoldExecutionTargets(axis, h);
      const outcomes = evaluateCandidateVsGoldAr({ candles: axis, axisDates, horizonDays: h, candidate });
      for (const outcome of outcomes) {
        // P2-G1-2: IC/HAC строго по срезу режима строки, а не по полной истории.
        const slice = (vals: ReadonlyArray<number | null>): Array<number | null> =>
          outcome.regime === "post_2022"
            ? vals.filter((_, t) => axisDates[t] >= GLI_POST_2022_START)
            : [...vals];
        const hac = computeHacRegressionStat(slice(candidate), slice(targets), h);
        rows.push({
          ...outcome, candidateId: spec.id, labelRu: spec.labelRu, subindex: spec.subindex,
          contour: spec.contour, horizonDays: h,
          spearmanIc: hac?.spearmanIc ?? 0, hacTStat: hac?.hacTStat ?? 0,
        });
      }
    }
  }
  return finalizeGliCandidateRanking(rows);
}

function printTable1(rows: ReturnType<typeof finalizeGliCandidateRanking>): void {
  console.log("\n## Таблица 1. Рейтинг кандидатов золота против Gold-AR (Purged Walk-Forward)");
  console.log("");
  console.log("| Кандидат | h | Режим | N | N_eff | IC | HAC t | RMSE-доля | DM t | p_1s | BY q | FalseSignal % | превосходит |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  const fmt = (x: number | null, digits = 3): string => (x === null ? "—" : x.toFixed(digits));
  for (const r of rows) {
    console.log(
      `| ${r.candidateId} | ${r.horizonDays} | ${r.regime} | ${r.sampleN} | ${r.effectiveN.toFixed(0)} | ${fmt(r.spearmanIc)} | ${fmt(r.hacTStat, 2)} | ${fmt(r.oosRmseRatio)} | ${fmt(r.dmTStat, 2)} | ${fmt(r.dmPValueOneSided)} | ${fmt(r.byFdrQ)} | ${fmt(r.falseSignalRatePct, 1)} | ${r.beatsGoldAr ? "да" : "нет"} |`,
    );
  }
}

const pearson = (xs: readonly number[], ys: readonly number[]): number => {
  const mx = xs.reduce((a, v) => a + v, 0) / xs.length;
  const my = ys.reduce((a, v) => a + v, 0) / ys.length;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < xs.length; i += 1) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
};

/** Композит субиндекса: среднее стандартизованных колонок кандидатов с полярностью. */
function buildSubindexSeries(
  features: Record<GliCandidateId, Array<number | null>>,
): Record<GliSubindexId, Array<number | null>> {
  const bySubindex = new Map<GliSubindexId, Array<Array<number | null>>>();
  for (const spec of GLI_CANDIDATE_SPECS) {
    const z = computeCausalRobustZ(features[spec.id] ?? []).map((x) => (x === null ? null : x * spec.polarity));
    const bucket = bySubindex.get(spec.subindex) ?? [];
    bucket.push(z);
    bySubindex.set(spec.subindex, bucket);
  }
  const n = (features[GLI_CANDIDATE_SPECS[0]!.id] ?? []).length;
  return Object.fromEntries(GLI_SUBINDICES.map((s) => {
    const cols = bySubindex.get(s) ?? [];
    return [s, Array.from({ length: n }, (_, t) => {
      const vals = cols.map((c) => c[t]).filter((x): x is number => x !== null && x !== undefined);
      return vals.length > 0 ? vals.reduce((a, v) => a + v, 0) / vals.length : null;
    })];
  })) as Record<GliSubindexId, Array<number | null>>;
}

function printTable2(subindex: Record<GliSubindexId, Array<number | null>>): void {
  console.log("\n## Таблица 2. Корреляции Пирсона 6 субиндексов (проверка мультиколлинеарности)");
  console.log("");
  console.log(`| | ${GLI_SUBINDICES.join(" | ")} |`);
  console.log(`|---|${GLI_SUBINDICES.map(() => "---").join("|")}|`);
  for (const a of GLI_SUBINDICES) {
    const cells = GLI_SUBINDICES.map((b) => {
      const pairs: Array<[number, number]> = [];
      for (let t = 0; t < subindex[a]!.length; t += 1) {
        const x = subindex[a]![t], y = subindex[b]![t];
        if (x !== null && y !== null) pairs.push([x, y]);
      }
      return pairs.length > 30 ? pearson(pairs.map((p) => p[0]), pairs.map((p) => p[1])).toFixed(2) : "—";
    });
    console.log(`| ${GLI_SUBINDEX_LABELS_RU[a]} | ${cells.join(" | ")} |`);
  }
}

/** Таблица 3: точность HAR-RV — корреляция и MAE прогнозной/фактической вол. */
function printTable3(axis: ReturnType<typeof readGoldAxis>): void {
  console.log("\n## Таблица 3. Точность прогноза волатильности HAR-RV (годовые доли)");
  console.log("");
  console.log("| Горизонт, дн. | N | Корреляция | MAE (годовых долей) |");
  console.log("|---|---|---|---|");
  const har = computeGoldHarVolatility(axis);
  for (const h of HAR_HORIZONS) {
    const forecasts: number[] = [];
    const realized: number[] = [];
    for (let t = 0; t + h < har.v1.length; t += 1) {
      const v1 = har.v1[t], v5 = har.v5[t], v20 = har.v20[t];
      if (v1 === null || v5 === null || v20 === null) continue;
      const ahead: number[] = [];
      for (let s = t + 1; s <= t + h; s += 1) {
        const x = har.v1[s];
        if (x === null) break;
        ahead.push(x);
      }
      if (ahead.length !== h) continue;
      // §3.4: обе величины в годовых долях — HAR-комбинация без √(h/252)
      // против реализованной sqrt(mean v1[s]²), той же единицы.
      forecasts.push(computeHarAnnualForecast(v1, v5, v20));
      realized.push(Math.sqrt(ahead.reduce((acc, x) => acc + x * x, 0) / ahead.length));
    }
    const n = forecasts.length;
    const mae = n > 0
      ? forecasts.reduce((acc, x, i) => acc + Math.abs(x - realized[i]!), 0) / n
      : 0;
    const corr = n > 30 ? pearson(forecasts, realized) : 0;
    console.log(`| ${h} | ${n} | ${n > 30 ? corr.toFixed(3) : "—"} | ${n > 0 ? mae.toFixed(4) : "—"} |`);
  }
}

/** Режим --models: сводка ансамбля, 3 контура и 4 горизонта из payload. */
function printModels(payload: GliForecastPayload): void {
  const d = payload.descriptiveState;
  const subs = GLI_SUBINDICES.map((s) => {
    const v = d.subindices[s];
    return `${s}=${v === null ? "—" : v.toFixed(2)}`;
  }).join(", ");
  console.log("\n## Модели G2: сводка ансамбля");
  console.log("");
  console.log("| Параметр | Значение |");
  console.log("|---|---|");
  console.log(`| asOf | ${payload.asOf ?? "—"} |`);
  console.log(`| XAU/USD (закрытие) | ${payload.lastCloseUsd ?? "—"} |`);
  console.log(`| Сгенерировано | ${payload.generatedAt} |`);
  console.log(`| GLI_t | ${payload.ensemble.gliScore ?? "—"} |`);
  console.log(`| Зона | ${payload.ensemble.zoneLabelRu} |`);
  console.log(`| Активные контуры | ${payload.ensemble.activeContourCount}/3 |`);
  console.log(`| Ковариационный фактор | ${payload.ensemble.covarianceNormFactor ?? "—"} |`);
  console.log(`| Суверенная премия | z=${d.sovereignPremium.zScore?.toFixed(2) ?? "—"}, streak=${d.sovereignPremium.ewmaStreakBars}, прогрев=${d.sovereignPremium.warmupComplete ? "да" : "нет"} |`);
  console.log(`| Субиндексы | ${subs} |`);
  console.log("\n## Модели G2: контуры");
  console.log("| Контур | Допущенные факторы | Статус | DM t (post-2022) | RMSE ratio | BSS | NetAnn % | Гейт |");
  console.log("|---|---|---|---|---|---|---|---|");
  for (const c of Object.values(payload.contours)) {
    console.log(`| ${c.contour} | ${c.admittedExogenousIds.join(", ") || "—"} | ${c.status}${c.abstainReasons.length > 0 ? ` (${c.abstainReasons.join(", ")})` : ""} | ${c.oosPost2022.dmTStatVsAr.toFixed(2)} | ${c.oosPost2022.oosRmseRatio.toFixed(3)} | ${c.oosPost2022.brierSkillScore.toFixed(3)} | ${(c.oosPost2022.netReturnAnn * 100).toFixed(1)} | ${c.oosPost2022.gatePassed ? "да" : "нет"} |`);
  }
  console.log("\n## Модели G2: горизонты");
  console.log("| h | Статус | Point % | [P10..P90] % | P(>0) | HAR vol % | P(\\|Δ\\|>1.5·ATR) | Биржа/БПИФ/ОМС/Слитки | Драйверы Шепли |");
  console.log("|---|---|---|---|---|---|---|---|---|");
  for (const hz of Object.values(payload.horizons)) {
    const pct = (x: number | null, digits = 2): string => (x === null ? "—" : (x * 100).toFixed(digits));
    const covers = hz.channelCovers;
    const drivers = hz.topDrivers.map((d) => `${d.factorId}=${d.shapleyLog.toFixed(4)}`).join(", ") || "—";
    console.log(`| ${hz.horizonDays} | ${hz.status}${hz.abstainReasons.length > 0 ? ` (${hz.abstainReasons.join(", ")})` : ""} | ${pct(hz.pointLog)} | [${pct(hz.p10Log)}..${pct(hz.p90Log)}] | ${pct(hz.probUp, 1)} | ${pct(hz.volatility.annualVolForecast, 1)} | ${pct(hz.volatility.bigMoveProb, 1)} | ${covers.exchange ? "да" : "нет"}/${covers.fund ? "да" : "нет"}/${covers.oms ? "да" : "нет"}/${covers.bars ? "да" : "нет"} | ${drivers} |`);
    console.log(`| | Отмена: ${hz.invalidationRu.slice(0, 140)}${hz.invalidationRu.length > 140 ? "…" : ""} | | | | | | | |`);
  }
}

function printReport(db: Database.Database): void {
  const axis = readGoldAxis(db);
  if (axis.length === 0) throw new Error("chart_candles_daily не содержит свечей xauusd");
  console.log(`# GLI исследовательский отчёт (ось xauusd: ${axis.length} баров, ${axis[0]!.date}..${axis[axis.length - 1]!.date})`);
  printTable1(buildRankingRows(db));
  const features = buildGliCandidateFeatures(db, axis);
  printTable2(buildSubindexSeries(features));
  printTable3(axis);
}

function main(): void {
  const { sync, full, models } = parseArgs(process.argv);
  const db = openDb(sync);
  const close = (): void => db.close();
  if (models) {
    printModels(buildGliForecastPayload(db));
    close();
    return;
  }
  if (sync) {
    console.log("Синхронизация винтажей FRED/CFTC...");
    refreshGliVintages(db, { full }).then((result) => {
      console.log(`synced: ${JSON.stringify(result.synced)}`);
      console.log(`failed: ${JSON.stringify(result.failed)}`);
      printReport(db);
      close();
    }).catch((err: unknown) => {
      console.error("sync failed:", (err as Error).message);
      close();
      process.exitCode = 1;
    });
    return;
  }
  printReport(db);
  close();
}

main();
