/**
 * @fileoverview GLI Этап G1: execution-aligned таргет золота open[t+1]→close[t+1+h],
 * Purged Walk-Forward бенчмарк Gold-AR(1,5,20,63) vs Gold-AR + Candidate,
 * HAC Diebold–Mariano + BY-FDR и пороги окупаемости каналов metals-channels.
 * docs/ai/spec-gli-stage1.md §2.4. Переиспользование rmli-stats/rmli-incremental/
 * portfolio-matrix/rmli-transforms без дублирования (AGENTS.md §6.7).
 */

import {
  applyByFdr,
  buildPurgedWalkForwardSplits,
  computeHacRegressionStat,
} from "./rmli-stats";
import { dieboldMarianoT, normalCdf } from "./rmli-incremental";
import { computeCausalRobustZ } from "./rmli-transforms";
import { choleskySolve } from "./portfolio-matrix";
import { METALS_CHANNEL_DEFAULTS, type MetalsChannelId } from "./metals-channels";
import {
  computeCausalLogRet,
} from "./gli-factors";
import {
  GLI_POST_2022_START,
  type GliCandidateEvalRow,
} from "./gli-types";

const AR_LAGS = [1, 5, 20, 63] as const;
const MIN_TRAIN_ROWS = 120;
const RIDGE_ALPHA = 4.0;
const DM_HORIZON_BUFFER = 1;
const SIGNAL_EPS = 0.001;
const RMSE_BEATS_RATIO = 0.995;
const MIN_EFF_N = 8;
const FDR_ALPHA = 0.10;
const MIN_TRAIN_OBS_WF = 252;
const STEP_OBS_WF = 63;
const HURDLE_TWO_SIDED_CHANNELS = { exchange: 2, fund: 2, oms: 1, bars: 1 } as const;

export interface GliCandleRow {
  date: string;
  close: number;
}

/** Execution-aligned таргет ln(close[t+1+h]/open[t+1]) — гэп t→t+1 исключён (GL-T5). */
export function computeGoldExecutionTargets(
  candles: ReadonlyArray<{ date: string; open: number; close: number }>,
  h: number,
): Array<number | null> {
  return candles.map((_, t) => {
    const entry = candles[t + 1];
    const exit = candles[t + 1 + h];
    if (entry === undefined || exit === undefined) return null;
    if (!(entry.open > 0) || !(exit.close > 0)) return null;
    return Math.log(exit.close / entry.open);
  });
}

/** Возвращает строку матрицы признаков или null, если хоть один столбец не валиден. */
function designRow(zCols: ReadonlyArray<ReadonlyArray<number | null>>, t: number): number[] | null {
  const row: number[] = [1];
  for (const col of zCols) {
    const v = col[t];
    if (v === null || v === undefined || !Number.isFinite(v)) return null;
    row.push(v);
  }
  return row;
}

/** Ridge-регрессия с незаштрафованным свободным членом через choleskySolve. */
function fitRidge(rows: number[][], targets: number[]): number[] {
  const k = rows[0]!.length;
  const a: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < rows.length; i += 1) {
    const x = rows[i]!;
    const yv = targets[i] ?? 0;
    for (let p = 0; p < k; p += 1) {
      b[p] = (b[p] ?? 0) + x[p]! * yv;
      for (let q = 0; q < k; q += 1) a[p]![q] = (a[p]![q] ?? 0) + x[p]! * x[q]!;
    }
  }
  for (let p = 1; p < k; p += 1) a[p]![p] = (a[p]![p] ?? 0) + RIDGE_ALPHA;
  return choleskySolve(a, b);
}

const predict = (coef: number[], row: number[]): number => coef.reduce((acc, c, i) => acc + c * row[i]!, 0);

interface FoldErrorAccumulator {
  e0: number[];
  e1: number[];
  yhat1: number[];
  y: number[];
  t: number[];
}

/** Сбор парных OOS-ошибок (Model 0 = Gold-AR, Model 1 = Extended) по фолдам. */
function collectFoldErrors(
  folds: ReturnType<typeof buildPurgedWalkForwardSplits>,
  y: ReadonlyArray<number | null>,
  arCols: ReadonlyArray<ReadonlyArray<number | null>>,
  candCol: ReadonlyArray<number | null>,
): FoldErrorAccumulator {
  const acc: FoldErrorAccumulator = { e0: [], e1: [], yhat1: [], y: [], t: [] };
  for (const fold of folds) {
    const trainRows0: number[][] = [];
    const trainRows1: number[][] = [];
    const trainY: number[] = [];
    for (const s of fold.trainIndices) {
      const row0 = designRow(arCols, s);
      const row1 = designRow([...arCols, candCol], s);
      if (row0 === null || row1 === null) continue;
      const yv = y[s];
      if (yv === null || yv === undefined || !Number.isFinite(yv)) continue;
      trainRows0.push(row0);
      trainRows1.push(row1);
      trainY.push(yv);
    }
    if (trainRows0.length < MIN_TRAIN_ROWS) continue;
    const coef0 = fitRidge(trainRows0, trainY);
    const coef1 = fitRidge(trainRows1, trainY);
    for (const t of fold.testIndices) {
      const row0 = designRow(arCols, t);
      const row1 = designRow([...arCols, candCol], t);
      const yv = y[t];
      if (row0 === null || row1 === null || yv === null || yv === undefined || !Number.isFinite(yv)) continue;
      const pred0 = predict(coef0, row0);
      const pred1 = predict(coef1, row1);
      acc.e0.push(yv - pred0);
      acc.e1.push(yv - pred1);
      acc.yhat1.push(pred1);
      acc.y.push(yv);
      acc.t.push(t);
    }
  }
  return acc;
}

const meanSq = (xs: readonly number[]): number => xs.reduce((acc, v) => acc + v * v, 0) / xs.length;

const falseSignalRatePct = (acc: FoldErrorAccumulator): number => {
  let signaled = 0, wrong = 0;
  for (let k = 0; k < acc.yhat1.length; k += 1) {
    if (Math.abs(acc.yhat1[k]!) <= SIGNAL_EPS) continue;
    signaled += 1;
    if (Math.sign(acc.yhat1[k]!) !== Math.sign(acc.y[k]!)) wrong += 1;
  }
  return signaled > 0 ? (100 * wrong) / signaled : 0;
};

function outcomeOf(acc: FoldErrorAccumulator, h: number, regime: "full" | "post_2022"): Omit<GliCandidateEvalRow,
  "candidateId" | "labelRu" | "subindex" | "contour" | "horizonDays" | "byFdrQ" | "beatsGoldAr"> | null {
  if (acc.e0.length === 0) return null;
  const d = acc.e1.map((e1, k) => e1 ** 2 - acc.e0[k]! ** 2);
  const rmse0 = Math.sqrt(meanSq(acc.e0));
  const rmse1 = Math.sqrt(meanSq(acc.e1));
  const dm = dieboldMarianoT(d, h + DM_HORIZON_BUFFER);
  return {
    regime,
    sampleN: acc.e0.length,
    effectiveN: dm.nEff,
    spearmanIc: 0,
    hacTStat: 0,
    oosRmseAr: rmse0,
    oosRmseExt: rmse1,
    oosRmseRatio: rmse0 > 0 ? rmse1 / rmse0 : 1,
    deltaMse: d.reduce((x, v) => x + v, 0) / d.length,
    dmTStat: dm.t,
    dmPValueOneSided: normalCdf(dm.t),
    falseSignalRatePct: falseSignalRatePct(acc),
  };
}

/**
 * Парное сравнение Gold-AR(4) против Gold-AR(4) + Candidate на Purged
 * Walk-Forward фолдах (purge = h + 1 — буфер исполнения). Возвращает
 * исходы режимов "full" и "post_2022" (GL-T6).
 */
export function evaluateCandidateVsGoldAr(params: {
  candles: ReadonlyArray<{ date: string; open: number; close: number }>;
  axisDates: ReadonlyArray<string>;
  horizonDays: number;
  candidate: ReadonlyArray<number | null>;
}): Array<NonNullable<ReturnType<typeof outcomeOf>>> {
  const { candles, axisDates, horizonDays: h, candidate } = params;
  const closes = candles.map((c) => c.close);
  const arCols = AR_LAGS.map((lag) => computeCausalRobustZ(computeCausalLogRet(closes, lag)));
  const y = computeGoldExecutionTargets(candles, h);
  const folds = buildPurgedWalkForwardSplits({
    totalObs: candles.length,
    horizonDays: h + DM_HORIZON_BUFFER,
    minTrainObs: MIN_TRAIN_OBS_WF,
    stepObs: STEP_OBS_WF,
  });
  const acc = collectFoldErrors(folds, y, arCols, candidate);
  const full = outcomeOf(acc, h, "full");
  const postAcc: FoldErrorAccumulator = {
    e0: [], e1: [], yhat1: [], y: [], t: [],
  };
  for (let k = 0; k < acc.t.length; k += 1) {
    if (axisDates[acc.t[k]!]! < GLI_POST_2022_START) continue;
    postAcc.e0.push(acc.e0[k]!);
    postAcc.e1.push(acc.e1[k]!);
    postAcc.yhat1.push(acc.yhat1[k]!);
    postAcc.y.push(acc.y[k]!);
    postAcc.t.push(acc.t[k]!);
  }
  const post = outcomeOf(postAcc, h, "post_2022");
  const out: Array<NonNullable<ReturnType<typeof outcomeOf>>> = [];
  if (full !== null) out.push(full);
  if (post !== null) out.push(post);
  return out;
}

/**
 * Семейная поправка BY-FDR внутри пары (horizonDays, regime), допуск кандидата
 * и сортировка рейтинга по dmTStat ASC (наиболее сильное снижение ошибки сверху).
 */
export function finalizeGliCandidateRanking(
  rows: Array<Omit<GliCandidateEvalRow, "byFdrQ" | "beatsGoldAr">>,
): GliCandidateEvalRow[] {
  const groups = new Map<string, number[]>();
  rows.forEach((row, i) => {
    const key = `${row.horizonDays}|${row.regime}`;
    const bucket = groups.get(key) ?? [];
    bucket.push(i);
    groups.set(key, bucket);
  });
  const filled: GliCandidateEvalRow[] = rows.map((row) => ({ ...row, byFdrQ: null, beatsGoldAr: false }));
  for (const bucket of groups.values()) {
    const qValues = applyByFdr(bucket.map((i) => (rows[i]!.sampleN > 0 ? rows[i]!.dmPValueOneSided : null)));
    bucket.forEach((rowIdx, k) => {
      const q = qValues[k] ?? null;
      const row = filled[rowIdx]!;
      row.byFdrQ = q;
      row.beatsGoldAr = row.deltaMse < 0
        && row.oosRmseRatio < RMSE_BEATS_RATIO
        && q !== null && q <= FDR_ALPHA
        && row.effectiveN >= MIN_EFF_N;
    });
  }
  return filled.sort((a, b) => a.dmTStat - b.dmTStat);
}

/** IC/HAC-статистика кандидата против таргета — заполнение spearmanIc/hacTStat строки рейтинга. */
export function attachHacStats(
  row: Omit<GliCandidateEvalRow, "byFdrQ" | "beatsGoldAr">,
  candidate: ReadonlyArray<number | null>,
  targets: ReadonlyArray<number | null>,
): Omit<GliCandidateEvalRow, "byFdrQ" | "beatsGoldAr"> {
  const hac = computeHacRegressionStat(candidate, targets, row.horizonDays);
  return hac === null
    ? row
    : { ...row, spearmanIc: hac.spearmanIc, hacTStat: hac.hacTStat, sampleN: Math.max(row.sampleN, hac.sampleN) };
}

/**
 * Пороги окупаемости каналов золота: полный round-trip барьер в %
 * (НДС золота = 0 по ст. 149 НК РФ); GL-T7 проверяет карту covers.
 */
export function evaluateGoldChannelHurdles(expectedMovePct: number): Record<MetalsChannelId, boolean> {
  return {
    exchange: expectedMovePct >= HURDLE_TWO_SIDED_CHANNELS.exchange * METALS_CHANNEL_DEFAULTS.exchangeFeePercent,
    fund: expectedMovePct >= HURDLE_TWO_SIDED_CHANNELS.fund * METALS_CHANNEL_DEFAULTS.fundFeePercent,
    oms: expectedMovePct >= HURDLE_TWO_SIDED_CHANNELS.oms * METALS_CHANNEL_DEFAULTS.omsSpreadPercent,
    bars: expectedMovePct >= HURDLE_TWO_SIDED_CHANNELS.bars * METALS_CHANNEL_DEFAULTS.barsSpreadPercent,
  };
}
