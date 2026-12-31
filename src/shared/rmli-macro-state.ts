/**
 * @fileoverview RMLI Этап R2, Уровень 1: вектор макросостояния — фичевые
 * колонки (10 якорей × трансформации + hinge инверсии ОФЗ) и индекс
 * RMLI_t ∈ [-100, +100] по блокам A–F с экономической полярностью.
 * Каузально: только прошлые/текущие значения, цензура 2022.
 */

import {
  RMLI_CORE10_SPECS,
  type RmliCoreFactorId,
} from "./rmli-types";
import {
  applyStationaryTransform,
  computeCausalRobustZ,
} from "./rmli-transforms";
import {
  RMLI_BLOCKS,
  RMLI_REGIME_LABELS_RU,
  type RmliBlockId,
  type RmliFeatureColumn,
  type RmliMacroState,
} from "./rmli-model-types";

/** Порог блоков: минимум 3 доступных блока для ненулевого индекса. */
const RMLI_MIN_BLOCKS = 3;
/** Делитель tanh-сжатия суммы блоков. */
const RMLI_TANH_DIVISOR = 1.5;
/** Масштаб индекса. */
const RMLI_SCALE = 100;
const ROUND_1DP = 10;

const REGIME_THRESHOLD_SOFT = 35;
const REGIME_THRESHOLD_MODERATE_SOFT = 10;
const REGIME_THRESHOLD_NEUTRAL = -10;
const REGIME_THRESHOLD_MODERATE_HARD = -35;

function meanFinite(values: readonly (number | null)[]): number | null {
  const finite: number[] = [];
  for (const v of values) if (v !== null && Number.isFinite(v)) finite.push(v);
  if (finite.length === 0) return null;
  return finite.reduce((acc, v) => acc + v, 0) / finite.length;
}

/** Признаковая матрица: 10 якорей × все трансформации + hinge инверсии ОФЗ. */
export function buildRmliFeatureColumns(
  rawFactors: Record<RmliCoreFactorId, ReadonlyArray<number | null>>,
  axisDates: readonly string[],
): RmliFeatureColumn[] {
  const columns: RmliFeatureColumn[] = [];
  for (const spec of RMLI_CORE10_SPECS) {
    for (const transform of spec.transforms) {
      const stationary = applyStationaryTransform(rawFactors[spec.id], transform, axisDates, true);
      columns.push({
        id: `${spec.id}__${transform}`,
        factorId: spec.id,
        labelRu: `${spec.labelRu} · ${transform}`,
        values: computeCausalRobustZ(stationary),
      });
    }
  }
  columns.push(buildOfzInversionHingeColumn(rawFactors["ofz_slope_10y2y"] ?? [], axisDates));
  return columns;
}

/** Явная нелинейность §М7: hinge max(0, −наклон ОФЗ) с цензурой 2022. */
function buildOfzInversionHingeColumn(
  slope: ReadonlyArray<number | null>,
  axisDates: readonly string[],
): RmliFeatureColumn {
  const hinge = slope.map((v) => (v !== null && Number.isFinite(v) ? Math.max(0, -v) : null));
  const stationary = applyStationaryTransform(hinge, "level", axisDates, true);
  return {
    id: "ofz_inversion_hinge",
    factorId: "ofz_inversion_hinge",
    labelRu: "Инверсия кривой ОФЗ (hinge −наклон)",
    values: computeCausalRobustZ(stationary),
  };
}

function regimeLabel(score: number | null): string {
  if (score === null) return RMLI_REGIME_LABELS_RU.insufficient!;
  if (score >= REGIME_THRESHOLD_SOFT) return RMLI_REGIME_LABELS_RU.soft!;
  if (score >= REGIME_THRESHOLD_MODERATE_SOFT) return RMLI_REGIME_LABELS_RU.moderate_soft!;
  if (score > REGIME_THRESHOLD_NEUTRAL) return RMLI_REGIME_LABELS_RU.neutral!;
  if (score > REGIME_THRESHOLD_MODERATE_HARD) return RMLI_REGIME_LABELS_RU.moderate_hard!;
  return RMLI_REGIME_LABELS_RU.hard!;
}

/**
 * Макросостояние в точке atIndex: по каждому якорю первая трансформация →
 * каузальный робастный Z с полярностью; блок A–F = среднее доступных Z;
 * RMLI_t = 100·tanh(среднее блоков / 1.5) при ≥ 3 доступных блоках.
 */
export function computeMacroState(
  rawFactors: Record<RmliCoreFactorId, ReadonlyArray<number | null>>,
  axisDates: readonly string[],
  atIndex = axisDates.length - 1,
): RmliMacroState {
  const factorZScores: Record<string, number | null> = {};
  const blockValues: Record<RmliBlockId, Array<number | null>> = {
    A: [], B: [], C: [], D: [], E: [], F: [],
  };
  for (const spec of RMLI_CORE10_SPECS) {
    const stationary = applyStationaryTransform(rawFactors[spec.id], spec.transforms[0]!, axisDates, true);
    const zSeries = computeCausalRobustZ(stationary);
    const z = atIndex >= 0 && atIndex < zSeries.length ? zSeries[atIndex] ?? null : null;
    const oriented = z === null ? null : z * spec.polarity;
    factorZScores[spec.id] = oriented;
    blockValues[spec.block].push(oriented);
  }
  const blocks = {} as Record<RmliBlockId, number | null>;
  const blockMeans: number[] = [];
  let activeFactors = 0;
  for (const spec of RMLI_CORE10_SPECS) {
    const z = factorZScores[spec.id];
    if (z !== null && z !== undefined && Number.isFinite(z)) activeFactors += 1;
  }
  let activeBlocks = 0;
  for (const block of RMLI_BLOCKS) {
    const mean = meanFinite(blockValues[block]);
    blocks[block] = mean;
    if (mean !== null) {
      blockMeans.push(mean);
      activeBlocks += 1;
    }
  }
  const score = blockMeans.length >= RMLI_MIN_BLOCKS
    ? Math.max(-RMLI_SCALE, Math.min(RMLI_SCALE,
      Math.round((RMLI_SCALE * Math.tanh(meanFinite(blockMeans)! / RMLI_TANH_DIVISOR)) * ROUND_1DP) / ROUND_1DP))
    : null;
  return {
    asOf: atIndex >= 0 && atIndex < axisDates.length ? axisDates[atIndex]! : "",
    rmliScore: score,
    regimeLabelRu: regimeLabel(score),
    blocks,
    activeFactors,
    totalFactors: RMLI_CORE10_SPECS.length,
    activeBlocks,
    totalBlocks: RMLI_BLOCKS.length,
    factorZScores,
  };
}
