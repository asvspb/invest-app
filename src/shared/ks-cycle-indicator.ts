/**
 * @fileoverview Комплексный опережающий индикатор цикла КС (каскад 1→2→3): сборка
 * стадий на мастер-ось дат и полный ряд (0 look-ahead), живой бар RGBI с полной
 * заморозкой структурного статуса rgbi (TD-50). Агрегация точки — ks-cycle-aggregate.ts,
 * выравнивание/ховер/live-время — ks-cycle-align.ts (реэкспортированы ниже).
 * Чистые функции, без DOM.
 */

import {
  CONFIRMED_TREND_BONUS, computeStageSeries, FADING_MULT, keyRateBarAsOf, projectStageToDates,
  RAW_MAG_CEIL, RAW_MAG_FLOOR, RAW_MAG_NORM, sanitizeCycleBars,
} from "./ks-cycle-math";
import { aggregateKsCyclePoint, type KsCycleStageMap } from "./ks-cycle-aggregate";
import {
  KS_CYCLE_DEFAULTS, KS_CYCLE_STAGE_SPECS, ksCycleStageSpec,
  type KsCycleConfig, type KsCycleDailyBar, type KsCycleInputs, type KsCycleLiveBar,
  type KsCyclePoint, type KsCycleSeriesResult, type KsCycleStageKey, type KsCycleStageState,
} from "./ks-cycle-types";

export {
  alignKsCycleToCandles, isRenderableKsCyclePoint, latestRenderableKsCyclePoint,
  lookupKsCycleAtDate, pickKsCyclePointAt, resolveKsCycleLiveBarTime,
  toKsCycleHistBars, type KsCycleBarPalette,
} from "./ks-cycle-align";
export { aggregateKsCyclePoint } from "./ks-cycle-aggregate";

function sanitizeInputs(inputs: KsCycleInputs): {
  bars: Record<KsCycleStageKey, KsCycleDailyBar[]>; keyRate: KsCycleDailyBar[]; missing: string[];
} {
  const bars = {
    zcyc: sanitizeCycleBars(inputs.zcyc, false),
    ksExpect: sanitizeCycleBars(inputs.ru01y, false),
    rgbi: sanitizeCycleBars(inputs.rgbi, true),
  };
  const missing = KS_CYCLE_STAGE_SPECS.filter((spec) => bars[spec.key].length === 0).map((spec) => spec.ticker);
  return { bars, keyRate: sanitizeCycleBars(inputs.keyRate ?? [], false), missing };
}

/** Мастер-ось дат: rgbi (иначе Стадия 2, иначе zcyc). */
function masterAxis(bars: Record<KsCycleStageKey, KsCycleDailyBar[]>): string[] {
  const source = bars.rgbi.length > 0 ? bars.rgbi : bars.ksExpect.length > 0 ? bars.ksExpect : bars.zcyc;
  return source.map((b) => b.date);
}

/** Якорь уровня на одну дату: RU01Y (Стадия 2, доступная) − KEYRATE as-of (лаг ≤ max). */
function ksSpreadAt(stages: KsCycleStageMap, date: string, keyRate: readonly KsCycleDailyBar[], cfg: KsCycleConfig): number | null {
  const s2 = stages.ksExpect;
  if (s2.obsDate === null || s2.rawValue === null || s2.phase === "stale") return null;
  const kr = keyRateBarAsOf(keyRate, date, cfg.causalOffsetDays, cfg.maxKeyRateLagDays);
  return kr === null ? null : s2.rawValue - kr.close;
}

/** Полный ряд каскада: санитизация → стадии → проекция → якорь → агрегация (0 look-ahead). */
export function computeKsCycleSeries(inputs: KsCycleInputs, cfg: KsCycleConfig = KS_CYCLE_DEFAULTS): KsCycleSeriesResult {
  const { bars, keyRate, missing } = sanitizeInputs(inputs);
  const masterDates = masterAxis(bars);
  if (masterDates.length === 0) return { points: [], latest: null, missingTickers: missing };
  const states = {} as Record<KsCycleStageKey, KsCycleStageState[]>;
  for (const spec of KS_CYCLE_STAGE_SPECS) {
    states[spec.key] = projectStageToDates(spec, computeStageSeries(spec, bars[spec.key], cfg), bars[spec.key], masterDates, cfg);
  }
  const points: KsCyclePoint[] = [];
  for (let i = 0; i < masterDates.length; i += 1) {
    const stages: KsCycleStageMap = { zcyc: states.zcyc[i]!, ksExpect: states.ksExpect[i]!, rgbi: states.rgbi[i]! };
    points.push(aggregateKsCyclePoint(masterDates[i]!, stages, ksSpreadAt(stages, masterDates[i]!, keyRate, cfg), cfg));
  }
  return { points, latest: points.at(-1) ?? null, missingTickers: missing };
}

/** Тикер стадии по ключу (для загрузчика useChartKsCycle). */
export function ksCycleTickerOf(key: KsCycleStageKey): string {
  return ksCycleStageSpec(key).ticker;
}

/** Пересчёт стадии rgbi без мутации входов (копия ряда с подлитым живым баром). */
function mergeRgbi(base: readonly KsCycleDailyBar[], live: KsCycleLiveBar): KsCycleDailyBar[] {
  const merged = [...base];
  const last = merged.at(-1);
  if (last && last.date === live.date) merged[merged.length - 1] = { date: live.date, close: live.close };
  else merged.push({ date: live.date, close: live.close });
  return merged;
}

/** stageScore живого бара по замороженным множителям (levelBonus/fadeMult); при confirmedDir === 0 — без изменений. */
function liveStageScore(frozen: KsCycleStageState, slope20: number | null, thresholdEnter: number | null): number {
  if (frozen.confirmedDir === 0 || slope20 === null || thresholdEnter === null) return frozen.stageScore;
  const ratio = Math.min(RAW_MAG_CEIL, Math.max(RAW_MAG_FLOOR, Math.abs(slope20) / (RAW_MAG_NORM * thresholdEnter)));
  const levelBonus = frozen.phase === "confirmed_trend" ? CONFIRMED_TREND_BONUS : 0;
  const damped = (ratio + levelBonus) * (frozen.decelerating ? FADING_MULT : 1.0);
  return frozen.confirmedDir * Math.min(RAW_MAG_CEIL, Math.max(0, damped));
}

/**
 * Живой бар RGBI (TD-50): не мутирует входы; замораживает весь структурный статус
 * стадии rgbi (confirmedDir, vote, phase, isTurn, isEarlyBeforeMa200, decelerating)
 * и поля якоря ksSpreadPp/anchorVeto закрытой базы (RU01Y и KEYRATE — EOD-ряды) —
 * фаза каскада/vote/confirmCount/inOrder/divergences инвариантны к интрадей-тикам;
 * обновляются только числовые поля и величина stageScore (знак неизменен).
 * Невалидный/старый бар возвращает baseResult.
 */
export function evaluateKsCycleLiveBar(
  baseInputs: KsCycleInputs,
  baseResult: KsCycleSeriesResult,
  liveRgbiBar: KsCycleLiveBar,
  cfg: KsCycleConfig = KS_CYCLE_DEFAULTS,
): KsCycleSeriesResult {
  if (!Number.isFinite(liveRgbiBar.close) || liveRgbiBar.close <= 0) return baseResult;
  const lastDate = baseResult.points.at(-1)?.stages.rgbi.obsDate;
  if (lastDate !== null && lastDate !== undefined && liveRgbiBar.date < lastDate) return baseResult;
  const baseStage = baseResult.latest?.stages.rgbi;
  if (!baseStage) return baseResult;
  const merged = computeKsCycleSeries({ ...baseInputs, rgbi: mergeRgbi(baseInputs.rgbi, liveRgbiBar) }, cfg);
  const lastPoint = merged.points.at(-1);
  if (!lastPoint) return merged;
  const mergedRgbi = lastPoint.stages.rgbi;
  const frozen: KsCycleStageState = {
    ...mergedRgbi,
    confirmedDir: baseStage.confirmedDir, vote: baseStage.vote, phase: baseStage.phase,
    isTurn: baseStage.isTurn, isEarlyBeforeMa200: baseStage.isEarlyBeforeMa200, decelerating: baseStage.decelerating,
    stageScore: liveStageScore(baseStage, mergedRgbi.slope20, mergedRgbi.thresholdEnter),
  };
  const liveStages: KsCycleStageMap = { ...lastPoint.stages, rgbi: frozen };
  // Агрегат точки каскада пересчитывается от замороженных голосов rgbi: при replace
  // (live-дата = дата последнего бара RGBI) поля совпадают с базой; при append
  // (live-дата новее последней даты RGBI) стадии zcyc/ksExpect берутся as-of живой
  // даты и могут отличаться от базы, если ЦБ опубликовал наблюдение новее мастер-оси
  // (это не интрадей-мигание: структурный статус rgbi и якорь заморожены).
  // Якорь ksSpreadPp/anchorVeto переносится с закрытой базы без изменений (TD-50).
  const livePoint: KsCyclePoint = {
    ...aggregateKsCyclePoint(lastPoint.date, liveStages, baseResult.latest?.ksSpreadPp ?? null, cfg),
    isLiveBar: true,
  };
  return { ...merged, points: [...merged.points.slice(0, -1), livePoint], latest: livePoint };
}
