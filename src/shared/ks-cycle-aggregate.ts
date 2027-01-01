/**
 * @fileoverview Агрегация одной точки каскада «Цикла КС (1→2→3)» из состояний стадий:
 * таблица фаз v2 (правило нулевой оппозиции, 27 комбинаций), гейт якоря anchorVeto,
 * адресные расхождения, знакосогласованный скор. Вынесен из ks-cycle-indicator.ts,
 * чтобы разомкнуть цикл импорта align ↔ indicator. Чистые функции, без DOM.
 */

import {
  KS_CYCLE_STAGE_SPECS, type KsCycleConfig, type KsCycleDir, type KsCycleDivergenceCode,
  type KsCyclePhase, type KsCyclePoint, type KsCycleStageKey, type KsCycleStageState,
} from "./ks-cycle-types";

export type KsCycleStageMap = Record<KsCycleStageKey, KsCycleStageState>;

export function stageIsAvailable(stage: KsCycleStageState): boolean {
  return stage.phase !== "stale" && stage.phase !== "warmup";
}

/** Гвард нехватки данных: < 2 доступных стадий. */
function insufficientPoint(date: string, stages: KsCycleStageMap, available: number, warmupMa200: boolean, ksSpreadPp: number | null): KsCyclePoint {
  return {
    date, phase: "insufficient_data", direction: "neutral", score: 0, strength: 0,
    confirmCount: 0, availableStages: available as 0 | 1 | 2 | 3, inOrder: false,
    warmupMa200, isLiveBar: false, stages, divergences: [], ksSpreadPp, anchorVeto: false,
  };
}

/**
 * Классификация фаз v2 (ТЗ §2.3): правило нулевой оппозиции — любая комбинация
 * с одновременными +1 и −1 и любая внепорядковая (v1 = 0 с ненулевыми v2/v3) —
 * divergence; бесконфликтные (d,d,d)/(d,d,0)/(d,0,d)/(d,0,0) — confirmed/working/early;
 * (0,0,0) — neutral. Для divergence направление — по доминирующему взвешенному голосу
 * (tie-break по знаку rawScore).
 */
function classifyVotes(v1: KsCycleDir, v2: KsCycleDir, v3: KsCycleDir, rawScore: number): {
  phase: KsCyclePhase; dirNum: KsCycleDir; confirm: 0 | 1 | 2 | 3; inOrder: boolean; hasConflict: boolean;
} {
  const hasConflict = [v1, v2, v3].includes(1) && [v1, v2, v3].includes(-1);
  if (v1 === 0 && v2 === 0 && v3 === 0) {
    return { phase: "neutral", dirNum: 0, confirm: 0, inOrder: true, hasConflict };
  }
  if (!hasConflict && v1 !== 0) {
    const d = v1 as 1 | -1;
    const confirm = ((v1 === d ? 1 : 0) + (v2 === d ? 1 : 0) + (v3 === d ? 1 : 0)) as 0 | 1 | 2 | 3;
    const level = confirm === 3 ? "confirmed" : confirm === 2 ? "working" : "early";
    return { phase: `${d === 1 ? "easing" : "tightening"}_${level}`, dirNum: d, confirm, inOrder: true, hasConflict };
  }
  const w1 = KS_CYCLE_STAGE_SPECS[0]!.weight, w2 = KS_CYCLE_STAGE_SPECS[1]!.weight, w3 = KS_CYCLE_STAGE_SPECS[2]!.weight;
  const wSum = w1 * v1 + w2 * v2 + w3 * v3;
  const domVote: KsCycleDir = wSum > 0 ? 1 : wSum < 0 ? -1 : rawScore > 0 ? 1 : rawScore < 0 ? -1 : 0;
  const confirm = domVote === 0 ? 0 : ([v1, v2, v3].filter((v) => v === domVote).length as 0 | 1 | 2 | 3);
  return { phase: "divergence", dirNum: domVote, confirm, inOrder: false, hasConflict };
}

/** Сырой скор: взвешенная сумма вкладов доступных стадий, нормированная на вес × (n/3). */
function rawScoreOf(stages: KsCycleStageMap, flags: readonly boolean[]): number {
  let sum = 0;
  let weightSum = 0;
  KS_CYCLE_STAGE_SPECS.forEach((spec, i) => {
    if (!flags[i]) return;
    sum += spec.weight * stages[spec.key].stageScore;
    weightSum += spec.weight;
  });
  if (weightSum === 0) return 0;
  return (sum / weightSum) * (flags.filter(Boolean).length / 3);
}

/** Адресные коды расхождений в детерминированном порядке (ТЗ §2.3 п.3). */
function divergenceCodes(
  stages: KsCycleStageMap, flags: readonly boolean[], hasConflict: boolean, anchorVeto: boolean,
  dirNum: KsCycleDir, confirm: number,
): KsCycleDivergenceCode[] {
  const v1 = stages.zcyc.vote, v2 = stages.ksExpect.vote, v3 = stages.rgbi.vote;
  const [a1, a2, a3] = flags;
  const codes: KsCycleDivergenceCode[] = [];
  if (v2 !== 0 && a1 && v1 !== v2) codes.push("ks_without_zcyc");
  if (v2 !== 0 && a3 && v3 !== v2) codes.push("ks_without_rgbi");
  if (v3 !== 0 && a2 && v2 !== v3) codes.push("rgbi_without_ks");
  if (hasConflict) codes.push("stage_conflict");
  if (anchorVeto) codes.push("anchor_veto");
  if (confirm >= 2 && dirNum !== 0
    && ((v1 === dirNum && a1 && stages.zcyc.decelerating) || (v2 === dirNum && a2 && stages.ksExpect.decelerating))) {
    codes.push("impulse_fading");
  }
  return codes;
}

/** Итоговый score ∈ [-1..+1] (ТЗ §2.3 п.4): out-of-order дисконт + капы якоря/одиночки. */
function scoreOf(
  rawScore: number, dirNum: KsCycleDir, inOrder: boolean, confirm: number, anchorVeto: boolean, cfg: KsCycleConfig,
): { score: number; strength: number } {
  if (dirNum === 0) return { score: 0, strength: 0 };
  let score = rawScore;
  if (!inOrder) {
    score *= cfg.outOfOrderPenalty;
    if (anchorVeto) score = Math.min(cfg.anchorVetoScoreCap, Math.max(-cfg.anchorVetoScoreCap, score));
    else if (confirm <= 1) score = Math.min(cfg.singleOutOfOrderCap, Math.max(-cfg.singleOutOfOrderCap, score));
  }
  const s = score === 0 ? 0 : score; // нормализация -0 → 0
  return { score: s, strength: Math.round(Math.abs(s) * 100) };
}

/** Агрегация одной точки каскада (используется рядом и живым баром). */
export function aggregateKsCyclePoint(date: string, stages: KsCycleStageMap, ksSpreadPp: number | null, cfg: KsCycleConfig): KsCyclePoint {
  const flags = [stageIsAvailable(stages.zcyc), stageIsAvailable(stages.ksExpect), stageIsAvailable(stages.rgbi)];
  const availableStages = flags.filter(Boolean).length;
  const warmupMa200 = flags.some((on, i) => on && stages[KS_CYCLE_STAGE_SPECS[i]!.key].ma200 === null);
  if (availableStages < 2) return insufficientPoint(date, stages, availableStages, warmupMa200, ksSpreadPp);
  const rawScore = rawScoreOf(stages, flags);
  let { phase, dirNum, confirm, inOrder, hasConflict } = classifyVotes(
    stages.zcyc.vote, stages.ksExpect.vote, stages.rgbi.vote, rawScore,
  );
  // Гейт экономического якоря уровня (ТЗ §2.3 п.2): направленная фаза запрещена,
  // пока спред RU01Y − КС противоречит её направлению сильнее ±anchorVetoThresholdPp.
  let anchorVeto = false;
  if (ksSpreadPp !== null && phase !== "neutral" && phase !== "divergence") {
    if ((dirNum === -1 && ksSpreadPp < -cfg.anchorVetoThresholdPp) || (dirNum === 1 && ksSpreadPp > cfg.anchorVetoThresholdPp)) {
      phase = "divergence";
      inOrder = false;
      anchorVeto = true;
    }
  }
  const { score, strength } = scoreOf(rawScore, dirNum, inOrder, confirm, anchorVeto, cfg);
  return {
    date,
    phase,
    direction: dirNum === 1 ? "easing" : dirNum === -1 ? "tightening" : "neutral",
    score, strength, confirmCount: confirm,
    availableStages: availableStages as 2 | 3,
    inOrder, warmupMa200, isLiveBar: false, stages,
    divergences: divergenceCodes(stages, flags, hasConflict, anchorVeto, dirNum, confirm),
    ksSpreadPp, anchorVeto,
  };
}
