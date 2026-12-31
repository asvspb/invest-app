/**
 * @fileoverview Исследовательский CLI RMLI (Этап R1B): скрининг 10 якорных
 * факторов × трансформации × рынки × горизонты на локальной data/invest.db.
 * Read-only запуск: `npx tsx scripts/rmli-research-report.ts`.
 * Печатает markdown-таблицу Rank IC / HAC t / N_eff / Block-p / BY-FDR q
 * и OOS MAE наивного бенчмарка Zero Excess по Purged Walk-Forward.
 */

import Database from "better-sqlite3";
import fs from "node:fs";
import {
  RMLI_CORE10_SPECS,
  RMLI_HORIZONS,
  RMLI_MARKETS,
  RMLI_POST_2022_START,
  type RmliCoreFactorId,
  type RmliHorizonDays,
} from "../src/shared/rmli-types";
import { buildPurgedWalkForwardSplits, computeHacRegressionStat, stationaryBlockPermutationPValue, applyByFdr } from "../src/shared/rmli-stats";
import { applyStationaryTransform } from "../src/shared/rmli-transforms";
import { computeBaselinePredictions, computeForwardExcessTargets } from "../src/shared/rmli-targets";
import {
  buildMasterAxis,
  buildRawFactorMap,
  buildTargetInputs,
} from "../server/rmli-dataset";
import { buildRmliForecastPayload } from "../server/rmli-forecast";
import { buildRmliExtendedColumns, countExtendedAvailable } from "../server/rmli-extended";
import {
  applyIncrementalAdmission,
  evaluateIncrementalCandidate,
  type IncrementalCandidateVerdict,
} from "../src/shared/rmli-incremental";
import { buildRmliFeatureColumns } from "../src/shared/rmli-macro-state";

const DB_PATH = "data/invest.db";
const SCREENING_PERMUTATIONS = 200;
const PERMUTATION_SEED = 20221231;
const FDR_THRESHOLD = 0.1;
const MIN_ABS_IC_FOR_PRINT = 0;
const MIN_SAMPLE_N = 30;
const MIN_TRAIN_OBS = 252;
const WF_STEP_OBS = 63;
const WF_HORIZON_MAX = 126;

interface ScreenRow {
  factor: string;
  transform: string;
  market: string;
  horizon: number;
  regime: "full" | "post_2022";
  n: number;
  nEff: number;
  ic: number;
  hacT: number;
  blockP: number | null;
  byQ: number | null;
  pass: boolean;
}

function collectPairs(
  transformed: ReadonlyArray<number | null>,
  targets: ReadonlyArray<number | null>,
  axis: readonly string[],
  startInclusive: string,
): { x: Array<number | null>; y: Array<number | null> } {
  const x: Array<number | null> = [];
  const y: Array<number | null> = [];
  for (let t = 0; t < axis.length; t += 1) {
    if (axis[t]! < startInclusive) continue;
    x.push(transformed[t] ?? null);
    y.push(targets[t] ?? null);
  }
  return { x, y };
}

function runScreening(db: Database.Database, axis: readonly string[]): ScreenRow[] {
  // P2-4d: сырые факторы и трансформации считаются один раз до цикла скрининга —
  // внутри вложенного цикла повторных обращений к SQLite нет.
  const rawFactors = buildRawFactorMap(db, axis);
  const transformedCache = new Map<string, Array<number | null>>();
  const transformedOf = (factorId: RmliCoreFactorId, transform: string): Array<number | null> => {
    const key = `${factorId}__${transform}`;
    const cached = transformedCache.get(key);
    if (cached !== undefined) return cached;
    const series = applyStationaryTransform(rawFactors[factorId], transform as Parameters<typeof applyStationaryTransform>[1], axis, true);
    transformedCache.set(key, series);
    return series;
  };
  const targetInput = buildTargetInputs(db, axis);
  const targetsByHorizon = new Map<RmliHorizonDays, Record<string, Array<number | null>>>();
  for (const horizon of RMLI_HORIZONS) {
    targetsByHorizon.set(horizon, computeForwardExcessTargets(targetInput, horizon).targets);
  }
  const allRows: ScreenRow[] = [];
  for (const horizon of RMLI_HORIZONS) {
    const targets = targetsByHorizon.get(horizon)!;
    for (const market of [...RMLI_MARKETS, "export_vs_domestic"]) {
      const series = targets[market];
      if (!series) continue;
      for (const spec of RMLI_CORE10_SPECS) {
        for (const transform of spec.transforms) {
          const transformed = transformedOf(spec.id, transform);
          for (const regime of ["full", "post_2022"] as const) {
            const start = regime === "full" ? "0000-01-01" : RMLI_POST_2022_START;
            const { x, y } = collectPairs(transformed, series, axis, start);
            const stat = computeHacRegressionStat(x, y, horizon);
            if (stat === null || stat.sampleN < MIN_SAMPLE_N) continue;
            const blockP = stationaryBlockPermutationPValue(
              x, y, horizon, SCREENING_PERMUTATIONS, PERMUTATION_SEED,
            );
            allRows.push({
              factor: spec.id,
              transform,
              market,
              horizon,
              regime,
              n: stat.sampleN,
              nEff: Math.round(stat.effectiveN * 10) / 10,
              ic: Math.round(stat.spearmanIc * 10000) / 10000,
              hacT: Math.round(stat.hacTStat * 100) / 100,
              blockP: blockP === null ? null : Math.round(blockP * 1000) / 1000,
              byQ: null,
              pass: false,
            });
          }
        }
      }
    }
  }
  return finalizeFdr(allRows);
}

function finalizeFdr(rows: ScreenRow[]): ScreenRow[] {
  const groups = new Map<string, number[]>();
  for (let i = 0; i < rows.length; i += 1) {
    const key = `${rows[i]!.regime}|${rows[i]!.market}|${rows[i]!.horizon}`;
    const bucket = groups.get(key) ?? [];
    bucket.push(i);
    groups.set(key, bucket);
  }
  for (const indices of groups.values()) {
    const ps = indices.map((i) => {
      const blockP = rows[i]!.blockP;
      return blockP === null ? 1 : blockP;
    });
    const by = applyByFdr(ps);
    for (let k = 0; k < indices.length; k += 1) {
      const row = rows[indices[k]!]!;
      row.byQ = by[k] === null ? null : Math.round(by[k]! * 1000) / 1000;
      row.pass = row.byQ !== null && row.byQ <= FDR_THRESHOLD && Math.abs(row.ic) > MIN_ABS_IC_FOR_PRINT;
    }
  }
  return rows;
}

function zeroExcessMae(targetInput: ReturnType<typeof buildTargetInputs>, axis: readonly string[]): number | null {
  const targets = computeForwardExcessTargets(targetInput, WF_HORIZON_MAX).targets;
  const imoex = targets.imoex_tr;
  if (!imoex || imoex.every((v) => v === null)) return null;
  const { zeroExcess } = computeBaselinePredictions(imoex, WF_HORIZON_MAX);
  const folds = buildPurgedWalkForwardSplits({
    totalObs: axis.length,
    horizonDays: WF_HORIZON_MAX,
    minTrainObs: MIN_TRAIN_OBS,
    stepObs: WF_STEP_OBS,
  });
  const errs: number[] = [];
  for (const fold of folds) {
    for (const t of fold.testIndices) {
      const actual = imoex[t];
      if (actual === null) continue;
      errs.push(Math.abs(actual - (zeroExcess[t] ?? 0)));
    }
  }
  return errs.length === 0 ? null : errs.reduce((a, b) => a + b, 0) / errs.length;
}

const PCT = (v: number | null): string => (v === null ? "—" : `${(100 * v).toFixed(2)}%`);

/** CLI --models: компактная markdown-таблица прогнозов 3 горизонта × 7 рынков. */
function printModels(db: Database.Database): void {
  const payload = buildRmliForecastPayload(db);
  console.info(`RMLI forecast: asOf=${payload.asOf} RMLI_t=${payload.macroState.rmliScore ?? "—"} «${payload.macroState.regimeLabelRu}» seeded=${payload.datasetSummary.vintageSeeded}`);
  console.info("| H | Рынок | Статус | point | [P10..P90] | P(>cash) | post22 BSS | NetAnn | gate | причины |");
  console.info("|---|---|---|---|---|---|---|---|---|---|");
  for (const horizon of RMLI_HORIZONS) {
    for (const f of payload.horizons[horizon]) {
      const band = f.p10ExcessLog === null ? "—"
        : `[${(100 * f.p10ExcessLog).toFixed(2)}% .. ${(100 * f.p90ExcessLog).toFixed(2)}%]`;
      console.info(
        `| ${horizon} | ${f.market} | ${f.status} | ${PCT(f.pointExcessLog)} | ${band} | ${PCT(f.probAboveCash)} | ${f.oosPost2022.brierSkillScore === null ? "—" : f.oosPost2022.brierSkillScore.toFixed(3)} | ${PCT(f.oosPost2022.netExcessReturnAnn)} | ${f.oosPost2022.gatePassed ? "да" : "нет"} | ${f.abstainReasons.join(",") || "—"} |`,
      );
    }
  }
}

/** CLI --incremental: парный отбор 26 кандидатов поверх Core-10 (R4A). */
function printIncremental(db: Database.Database, axis: readonly string[]): void {
  const targetInput = buildTargetInputs(db, axis);
  const coreCols = buildRmliFeatureColumns(buildRawFactorMap(db, axis), axis);
  const candidates = buildRmliExtendedColumns(db, axis);
  console.info(`Инкрементальный отбор: кандидатов доступно ${countExtendedAvailable(candidates)} / ${candidates.length}`);
  console.info("| H | Рынок | Кандидат | N | N_eff | ΔLogLoss | ΔBrier | DM t | p | BY q | Вердикт |");
  console.info("|---|---|---|---|---|---|---|---|---|---|---|");
  const fmt = (v: number): string => Math.round(v * 100_000) / 100_000 === 0 ? "0" : v.toFixed(5);
  for (const horizon of RMLI_HORIZONS) {
    const targets = computeForwardExcessTargets(targetInput, horizon).targets;
    const rows: Array<Omit<IncrementalCandidateVerdict, "byQ" | "admitted">> = [];
    for (const market of RMLI_MARKETS) {
      const y = targets[market] ?? [];
      for (const cand of candidates) {
        if (!cand.values.some((v) => v !== null && Number.isFinite(v))) continue;
        rows.push(evaluateIncrementalCandidate({
          featureCols: coreCols, candidateCol: cand, y, axisDates: axis, horizonDays: horizon, market,
        }));
      }
    }
    for (const v of applyIncrementalAdmission(rows)) {
      console.info(
        `| ${horizon} | ${v.market} | ${v.candidateId} | ${v.nPaired} | ${v.nEff.toFixed(1)} | ${fmt(v.deltaLogLoss)} | ${fmt(v.deltaBrier)} | ${v.dmT.toFixed(2)} | ${v.pOneSided.toFixed(4)} | ${v.byQ === null ? "—" : v.byQ.toFixed(4)} | ${v.admitted ? "ADMIT" : "REJECT"} |`,
      );
    }
  }
}

function main(): void {
  if (!fs.existsSync(DB_PATH)) {
    console.info(`БД ${DB_PATH} не найдена — запустите pnpm dev для сборки кешей. Отчёт пропущен.`);
    return;
  }
  const db = new Database(DB_PATH, { readonly: true });
  const axis = buildMasterAxis(db);
  console.info(`RMLI research report: ось ${axis.length} торговых дней, ${axis[0] ?? "?"} … ${axis.at(-1) ?? "?"}`);
  if (process.argv.includes("--models")) {
    printModels(db);
    db.close();
    return;
  }
  if (process.argv.includes("--incremental")) {
    printIncremental(db, axis);
    db.close();
    return;
  }
  const rows = runScreening(db, axis);
  console.info("| Фактор | Трансф. | Рынок | H | Режим | N | N_eff | IC | HAC t | Block p | BY q | q<=0.10 |");
  console.info("|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const r of rows) {
    console.info(
      `| ${r.factor} | ${r.transform} | ${r.market} | ${r.horizon} | ${r.regime} | ${r.n} | ${r.nEff} | ${r.ic} | ${r.hacT} | ${r.blockP ?? "—"} | ${r.byQ ?? "—"} | ${r.pass ? "да" : "нет"} |`,
    );
  }
  const mae = zeroExcessMae(buildTargetInputs(db, axis), axis);
  console.info(`Zero Excess (100% RUSFARIND) OOS MAE на 126д: ${mae === null ? "нет данных" : mae.toFixed(6)}`);
  db.close();
}

main();
