/**
 * @fileoverview RMLI Этап R2, Уровень 2: взвешенная Time-Decayed Ridge
 * (полупериод 504 торговых дня, цензура 2022 на обеих границах окна,
 * перехват без штрафа) и внутренний purged CV подбор alpha.
 * Решение СЛАУ — choleskySolve из portfolio-matrix.ts (переиспользование).
 */

import { choleskySolve } from "./portfolio-matrix";
import { CENSORED_BREAK_END, CENSORED_BREAK_START } from "./rmli-types";
import {
  RMLI_FALLBACK_ALPHA,
  RMLI_HALF_LIFE_DAYS,
  RMLI_MIN_ACTIVE_FEATURES,
  RMLI_MIN_FEATURE_COVERAGE,
  RMLI_MIN_TRAIN_ROWS,
  RMLI_RIDGE_ALPHA_GRID,
  type RmliFactorContribution,
  type RmliFeatureColumn,
} from "./rmli-model-types";

export interface RmliRidgeModel {
  intercept: number;
  betas: number[];
  meanX: number[];
  activeColIds: string[];
  factorIds: string[];
  labelRus: string[];
  alpha: number;
  trainRows: number;
}

export interface FitRidgeParams {
  featureCols: readonly RmliFeatureColumn[];
  y: ReadonlyArray<number | null>;
  axisDates: readonly string[];
  trainIndices: readonly number[];
  horizonDays: number;
  /** testStart фолда или axisDates.length для живого прогноза. */
  anchorIndex: number;
  alpha: number;
  halfLifeDays?: number;
  /** Индекс живой даты: колонка обязана быть конечной в этой точке. */
  requiredFiniteAtIndex?: number;
}

function isCensoredBreakDate(date: string | undefined): boolean {
  return date !== undefined && date >= CENSORED_BREAK_START && date <= CENSORED_BREAK_END;
}

function colValueAt(col: RmliFeatureColumn, index: number): number | null {
  const v = col.values[index];
  return v !== undefined && v !== null && Number.isFinite(v) ? v : null;
}

interface SelectedColsAndRows {
  activeCols: RmliFeatureColumn[];
  validRows: number[];
}

/**
 * Отбор активных колонок с экспоненциально взвешенным покрытием (веса = у Ridge),
 * сортировка по wCov, жадный сброс самой редкой колонки при validRows < 180.
 */
function selectActiveColumnsAndRows(
  params: FitRidgeParams,
  usable: readonly number[],
  halfLife: number,
): SelectedColsAndRows | null {
  const weights = usable.map((s) => {
    const age = Math.max(0, params.anchorIndex - params.horizonDays - s);
    return Math.pow(2, -age / halfLife);
  });
  const weightTotal = weights.reduce((acc, w) => acc + w, 0);
  const scored = params.featureCols
    .map((col, order) => {
      if (params.requiredFiniteAtIndex !== undefined && colValueAt(col, params.requiredFiniteAtIndex) === null) {
        return null;
      }
      let finiteWeight = 0;
      for (let i = 0; i < usable.length; i += 1) {
        if (colValueAt(col, usable[i]!) !== null) finiteWeight += weights[i]!;
      }
      const wCov = weightTotal > 0 ? finiteWeight / weightTotal : 0;
      return wCov >= RMLI_MIN_FEATURE_COVERAGE ? { col, wCov, order } : null;
    })
    .filter((entry): entry is { col: RmliFeatureColumn; wCov: number; order: number } => entry !== null)
    .sort((a, b) => b.wCov - a.wCov || a.order - b.order);
  let activeCols = scored.map((entry) => entry.col);
  let validRows = intersectionRows(usable, activeCols);
  while (validRows.length < RMLI_MIN_TRAIN_ROWS && activeCols.length > RMLI_MIN_ACTIVE_FEATURES) {
    activeCols = activeCols.slice(0, -1);
    validRows = intersectionRows(usable, activeCols);
  }
  if (activeCols.length < RMLI_MIN_ACTIVE_FEATURES || validRows.length < RMLI_MIN_TRAIN_ROWS) return null;
  return { activeCols, validRows };
}

function intersectionRows(usable: readonly number[], activeCols: readonly RmliFeatureColumn[]): number[] {
  return usable.filter((s) => activeCols.every((col) => colValueAt(col, s) !== null));
}

/** Time-Decayed Ridge: null — не хватает активных фич или train-строк. */
export function fitTimeDecayedRidge(params: FitRidgeParams): RmliRidgeModel | null {
  const halfLife = params.halfLifeDays ?? RMLI_HALF_LIFE_DAYS;
  const usable = params.trainIndices.filter((s) => {
    const target = params.y[s];
    if (target === null || target === undefined || !Number.isFinite(target)) return false;
    if (isCensoredBreakDate(params.axisDates[s])) return false;
    return !isCensoredBreakDate(params.axisDates[s + params.horizonDays]);
  });
  if (usable.length === 0) return null;
  const selected = selectActiveColumnsAndRows(params, usable, halfLife);
  if (selected === null) return null;
  const activeCols = selected.activeCols;
  const validRows = selected.validRows;
  let weightSum = 0;
  const weights = validRows.map((s) => {
    const age = Math.max(0, params.anchorIndex - params.horizonDays - s);
    const w = Math.pow(2, -age / halfLife);
    weightSum += w;
    return w;
  });
  const normWeights = weights.map((w) => w / weightSum);
  const meanY = validRows.reduce((acc, s, i) => acc + normWeights[i]! * (params.y[s] as number), 0);
  const meanX = activeCols.map((col) =>
    validRows.reduce((acc, s, i) => acc + normWeights[i]! * (colValueAt(col, s) as number), 0),
  );
  const k = activeCols.length;
  const a: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b = new Array<number>(k).fill(0);
  for (let i = 0; i < validRows.length; i += 1) {
    const s = validRows[i]!;
    const w = normWeights[i]!;
    const dx = activeCols.map((col, j) => (colValueAt(col, s) as number) - meanX[j]!);
    const dy = (params.y[s] as number) - meanY;
    for (let j = 0; j < k; j += 1) {
      const dxj = dx[j] ?? 0;
      b[j] = (b[j] ?? 0) + w * dxj * dy;
      const arow = a[j]!;
      for (let l = j; l < k; l += 1) arow[l] = (arow[l] ?? 0) + w * dxj * (dx[l] ?? 0);
    }
  }
  for (let j = 0; j < k; j += 1) {
    a[j]![j]! += params.alpha;
    for (let l = 0; l < j; l += 1) a[j]![l] = a[l]![j]!;
  }
  const betas = choleskySolve(a, [...b]);
  const intercept = meanY - betas.reduce((acc, beta, j) => acc + beta * meanX[j]!, 0);
  return {
    intercept, betas: [...betas], meanX,
    activeColIds: activeCols.map((col) => col.id),
    factorIds: activeCols.map((col) => col.factorId), labelRus: activeCols.map((col) => col.labelRu),
    alpha: params.alpha, trainRows: validRows.length,
  };
}

export interface SelectAlphaParams {
  featureCols: readonly RmliFeatureColumn[];
  y: ReadonlyArray<number | null>;
  axisDates: readonly string[];
  trainIndices: readonly number[];
  horizonDays: number;
  requiredFiniteAtIndex?: number;
}

/** Purged CV: innerTrain <= innerVal[0] − h, лучший alpha по MSE (ties → больше alpha). */
export function selectRidgeAlphaPurged(params: SelectAlphaParams): number {
  const from = Math.floor(params.trainIndices.length * 0.75);
  const innerVal = params.trainIndices.slice(from);
  const innerValStart = innerVal[0] ?? 0;
  const innerTrain = params.trainIndices.filter((s) => s <= innerValStart - params.horizonDays);
  if (innerTrain.length < RMLI_MIN_TRAIN_ROWS || innerVal.length < 20) return RMLI_FALLBACK_ALPHA;
  let bestAlpha = RMLI_FALLBACK_ALPHA;
  let bestMse = Number.POSITIVE_INFINITY;
  for (let g = RMLI_RIDGE_ALPHA_GRID.length - 1; g >= 0; g -= 1) {
    const alpha = RMLI_RIDGE_ALPHA_GRID[g]!;
    const model = fitTimeDecayedRidge({
      ...params, trainIndices: innerTrain, anchorIndex: innerValStart, alpha,
    });
    if (model === null) continue;
    const mse = innerMse(model, params.featureCols, params.y, innerVal);
    if (mse < bestMse - 1e-15) {
      bestMse = mse;
      bestAlpha = alpha;
    }
  }
  return bestAlpha;
}

function innerMse(
  model: RmliRidgeModel,
  featureCols: readonly RmliFeatureColumn[],
  y: ReadonlyArray<number | null>,
  indices: readonly number[],
): number {
  const byId = new Map(featureCols.map((col) => [col.id, col]));
  let sum = 0;
  let count = 0;
  for (const t of indices) {
    let pred = model.intercept;
    let ok = true;
    for (let j = 0; j < model.activeColIds.length; j += 1) {
      const col = byId.get(model.activeColIds[j]!);
      const v = col ? colValueAt(col, t) : null;
      if (v === null) { ok = false; break; }
      pred += model.betas[j]! * v;
    }
    const target = y[t];
    if (!ok || target === null || target === undefined || !Number.isFinite(target)) continue;
    sum += (target - pred) ** 2;
    count += 1;
  }
  return count === 0 ? Number.POSITIVE_INFINITY : sum / count;
}

export interface RidgePrediction {
  point: number;
  drivers: RmliFactorContribution[];
}

/** Прогноз в точке axisIndex + атрибуция вкладов по факторам (топ-3). */
export function predictRidgeWithDrivers(
  model: RmliRidgeModel,
  featureCols: readonly RmliFeatureColumn[],
  axisIndex: number,
): RidgePrediction | null {
  const byId = new Map(featureCols.map((col) => [col.id, col]));
  const perFactor = new Map<string, { labelRu: string; zValue: number; beta: number; contributionLog: number }>();
  let point = model.intercept;
  for (let j = 0; j < model.activeColIds.length; j += 1) {
    const col = byId.get(model.activeColIds[j]!);
    const v = col ? colValueAt(col, axisIndex) : null;
    if (v === null) return null;
    const beta = model.betas[j]!;
    const contributionLog = beta * (v - model.meanX[j]!);
    point += beta * v;
    const factorId = model.factorIds[j]!;
    const prev = perFactor.get(factorId);
    if (prev) {
      prev.contributionLog += contributionLog;
    } else {
      perFactor.set(factorId, {
        labelRu: model.labelRus[j]!,
        zValue: v,
        beta,
        contributionLog,
      });
    }
  }
  const drivers = [...perFactor.entries()]
    .map(([factorId, c]) => ({ factorId, ...c }))
    .sort((a, b) => Math.abs(b.contributionLog) - Math.abs(a.contributionLog))
    .slice(0, 3);
  return { point, drivers };
}
