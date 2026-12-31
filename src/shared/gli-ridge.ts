/**
 * @fileoverview GLI Этап G2: Time-Decayed Ridge для золота (полупериод 1260
 * торг. дней, БЕЗ цензуры MOEX весны 2022 — мировой рынок не закрывался,
 * labelSpan = h + 1), inner Purged CV подбор alpha и аналитические вклады
 * Шепли φ_j = β_j·(z_j − z̄_j,w) относительно взвешенного обучающего среднего.
 * Решение СЛАУ — choleskySolve из portfolio-matrix (переиспользование).
 */

import { choleskySolve } from "./portfolio-matrix";
import {
  GLI_FALLBACK_ALPHA,
  GLI_GOLD_AR_FACTOR_ID,
  GLI_GOLD_AR_FACTOR_LABEL_RU,
  GLI_HALF_LIFE_DAYS,
  GLI_MIN_TRAIN_ROWS,
  GLI_RIDGE_ALPHA_GRID,
} from "./gli-model-types";
import { GLI_CANDIDATE_SPECS } from "./gli-types";

export interface GliRidgeModel {
  intercept: number;
  betas: number[];
  meanX: number[];
  meanY: number;
  alpha: number;
  trainRows: number;
}

export interface FitGliRidgeParams {
  /** 4 стандартизованных лага Gold-AR: 1, 5, 20, 63. */
  arCols: ReadonlyArray<ReadonlyArray<number | null>>;
  /** Допущенные внешние стандартизованные признаки (может быть пустым). */
  exogenousCols: ReadonlyArray<ReadonlyArray<number | null>>;
  y: ReadonlyArray<number | null>;
  trainIndices: readonly number[];
  horizonDays: number;
  /** testStart фолда или live-индекс для боевого прогноза. */
  anchorIndex: number;
  alpha: number;
  halfLifeDays?: number;
}

const isVal = (v: number | null | undefined): v is number =>
  v !== null && v !== undefined && Number.isFinite(v);

/** Complete-case строки: пересечение конечных y[s] и всех колонок. */
export function gliCompleteCaseRows(
  cols: ReadonlyArray<ReadonlyArray<number | null>>,
  y: ReadonlyArray<number | null>,
  trainIndices: readonly number[],
): number[] {
  return trainIndices.filter((s) => {
    const target = y[s];
    if (!isVal(target)) return false;
    return cols.every((col) => isVal(col[s]));
  });
}

/** Time-Decayed Ridge золота; null — нехватка train-строк (GLI_MIN_TRAIN_ROWS). */
export function fitGliTimeDecayedRidge(params: FitGliRidgeParams): GliRidgeModel | null {
  const cols = [...params.arCols, ...params.exogenousCols];
  const halfLife = params.halfLifeDays ?? GLI_HALF_LIFE_DAYS;
  const labelSpan = params.horizonDays + 1;
  const rows = gliCompleteCaseRows(cols, params.y, params.trainIndices);
  if (rows.length < GLI_MIN_TRAIN_ROWS) return null;
  let weightSum = 0;
  const weights = rows.map((s) => {
    const age = Math.max(0, params.anchorIndex - labelSpan - s);
    const w = Math.pow(2, -age / halfLife);
    weightSum += w;
    return w;
  });
  const normWeights = weights.map((w) => w / weightSum);
  const meanY = rows.reduce((acc, s, i) => acc + normWeights[i]! * (params.y[s] as number), 0);
  const meanX = cols.map((col) =>
    rows.reduce((acc, s, i) => acc + normWeights[i]! * (col[s] as number), 0),
  );
  const k = cols.length;
  const a: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b = new Array<number>(k).fill(0);
  for (let i = 0; i < rows.length; i += 1) {
    const dx = cols.map((col, j) => (col[rows[i]!] as number) - meanX[j]!);
    const dy = (params.y[rows[i]!] as number) - meanY;
    for (let p = 0; p < k; p += 1) {
      b[p] = (b[p] ?? 0) + normWeights[i]! * dx[p]! * dy;
      for (let q = p; q < k; q += 1) a[p]![q] = (a[p]![q] ?? 0) + normWeights[i]! * dx[p]! * dx[q]!;
    }
  }
  for (let p = 0; p < k; p += 1) {
    a[p]![p] = (a[p]![p] ?? 0) + params.alpha;
    for (let q = 0; q < p; q += 1) a[p]![q] = a[q]![p]!;
  }
  const betas = choleskySolve(a, [...b]);
  // Свободный член без штрафа: intercept = meanY − Σβ·meanX (центрирование).
  const intercept = meanY - betas.reduce((acc, beta, j) => acc + beta * meanX[j]!, 0);
  return { intercept, betas: [...betas], meanX, meanY, alpha: params.alpha, trainRows: rows.length };
}

export interface SelectGliAlphaParams extends Omit<FitGliRidgeParams, "alpha"> {}

/** Inner Purged CV (purge = h + 1): ties MSE → больший alpha; нехватка строк → fallback. */
export function selectGliAlphaPurged(params: SelectGliAlphaParams): number {
  const from = Math.floor(params.trainIndices.length * 0.75);
  const innerVal = params.trainIndices.slice(from);
  const innerValStart = innerVal[0] ?? 0;
  const innerTrain = params.trainIndices.filter((s) => s <= innerValStart - (params.horizonDays + 1));
  if (innerTrain.length < GLI_MIN_TRAIN_ROWS || innerVal.length < 20) return GLI_FALLBACK_ALPHA;
  let bestAlpha = GLI_FALLBACK_ALPHA;
  let bestMse = Number.POSITIVE_INFINITY;
  for (let g = GLI_RIDGE_ALPHA_GRID.length - 1; g >= 0; g -= 1) {
    const alpha = GLI_RIDGE_ALPHA_GRID[g]!;
    const model = fitGliTimeDecayedRidge({ ...params, trainIndices: innerTrain, anchorIndex: innerValStart, alpha });
    if (model === null) continue;
    const mse = gliInnerMse(model, [...params.arCols, ...params.exogenousCols], params.y, innerVal);
    if (mse < bestMse - 1e-15) {
      bestMse = mse;
      bestAlpha = alpha;
    }
  }
  return bestAlpha;
}

function gliInnerMse(
  model: GliRidgeModel,
  cols: ReadonlyArray<ReadonlyArray<number | null>>,
  y: ReadonlyArray<number | null>,
  indices: readonly number[],
): number {
  let sum = 0;
  let count = 0;
  for (const t of indices) {
    const pred = predictGliLinear(model, cols, t);
    const target = y[t];
    if (pred === null || !isVal(target)) continue;
    sum += (target - pred) ** 2;
    count += 1;
  }
  return count === 0 ? Number.POSITIVE_INFINITY : sum / count;
}

/** Линейный прогноз в точке t (null — хоть одна колонка не конечна). */
function predictGliLinear(
  model: GliRidgeModel,
  cols: ReadonlyArray<ReadonlyArray<number | null>>,
  t: number,
): number | null {
  let point = model.intercept;
  for (let j = 0; j < cols.length; j += 1) {
    if (!isVal(cols[j]![t])) return null;
    point += model.betas[j]! * (cols[j]![t] as number);
  }
  return point;
}

export interface GliShapleyPrediction {
  point: number;
  drivers: Array<{ factorId: string; labelRu: string; shapleyLog: number; zValue: number }>;
}

/**
 * Прогноз в точке t + точные линейные вклады Шепли: φ_j = β_j·(z_j − z̄_j,w).
 * Тождество аддитивности: ŷ ≡ meanY + Σφ. Собственные лаги золота группируются
 * в драйвер "gold_ar_momentum", внешние — по candidateId.
 */
export function predictGliRidgeWithShapley(
  model: GliRidgeModel,
  params: FitGliRidgeParams,
  colIds: readonly string[],
  t: number,
): GliShapleyPrediction | null {
  const cols = [...params.arCols, ...params.exogenousCols];
  let point = model.intercept;
  const perFactor = new Map<string, { labelRu: string; shapleyLog: number; zValue: number }>();
  for (let j = 0; j < cols.length; j += 1) {
    if (!isVal(cols[j]![t])) return null;
    const z = cols[j]![t] as number;
    const phi = model.betas[j]! * (z - model.meanX[j]!);
    point += model.betas[j]! * z;
    const factorId = colIds[j]!;
    const prev = perFactor.get(factorId);
    if (prev) {
      prev.shapleyLog += phi;
    } else {
      perFactor.set(factorId, { labelRu: labelOf(factorId), shapleyLog: phi, zValue: z });
    }
  }
  const drivers = [...perFactor.entries()]
    .map(([factorId, c]) => ({ factorId, ...c }))
    .sort((a, b) => Math.abs(b.shapleyLog) - Math.abs(a.shapleyLog));
  return { point, drivers };
}

function labelOf(factorId: string): string {
  if (factorId === GLI_GOLD_AR_FACTOR_ID) return GLI_GOLD_AR_FACTOR_LABEL_RU;
  return GLI_CANDIDATE_SPECS.find((s) => s.id === factorId)?.labelRu ?? factorId;
}
