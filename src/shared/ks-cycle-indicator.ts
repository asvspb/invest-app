/**
 * @fileoverview Комплексный опережающий индикатор цикла КС (каскад 1→2→3): сборка
 * стадий на мастер-ось дат, классификация фаз, адресные расхождения, знакосогласованный
 * монотонный скор, выравнивание на бары графика D/W/M/Y и живой бар RGBI (TD-50).
 * Чистые функции, без DOM, 0 look-ahead (prefix-тест KC6).
 */

import { bucketKey, type ChartTimeframe } from "./candles-aggregate";
import {
  computeStageSeries, CONFIRMED_TREND_BONUS, FADING_MULT, projectStageToDates, RAW_MAG_CEIL,
  RAW_MAG_FLOOR, RAW_MAG_NORM, sanitizeCycleBars,
} from "./ks-cycle-math";
import {
  KS_CYCLE_DEFAULTS, KS_CYCLE_STAGE_SPECS, ksCycleStageSpec,
  type KsCycleConfig, type KsCycleDailyBar, type KsCycleDir, type KsCycleDivergenceCode,
  type KsCycleInputs, type KsCycleLiveBar, type KsCyclePoint, type KsCyclePhase,
  type KsCycleSeriesResult, type KsCycleStageKey, type KsCycleStageState,
} from "./ks-cycle-types";

const MS_PER_DAY = 86_400_000;

function sanitizeInputs(inputs: KsCycleInputs): { bars: Record<KsCycleStageKey, KsCycleDailyBar[]>; missing: string[] } {
  const bars = {
    zcyc: sanitizeCycleBars(inputs.zcyc, false),
    ksExpect: sanitizeCycleBars(inputs.ksExpect, false),
    rgbi: sanitizeCycleBars(inputs.rgbi, true),
  };
  const missing = KS_CYCLE_STAGE_SPECS.filter((spec) => bars[spec.key].length === 0).map((spec) => spec.ticker);
  return { bars, missing };
}

/** Мастер-ось дат: rgbi (иначе ksExpect, иначе zcyc). */
function masterAxis(bars: Record<KsCycleStageKey, KsCycleDailyBar[]>): string[] {
  const source = bars.rgbi.length > 0 ? bars.rgbi : bars.ksExpect.length > 0 ? bars.ksExpect : bars.zcyc;
  return source.map((b) => b.date);
}

function stageIsAvailable(stage: KsCycleStageState): boolean {
  return stage.phase !== "stale" && stage.phase !== "warmup";
}

/** Гвард нехватки данных: < 2 доступных стадий. */
function insufficientPoint(date: string, stages: Record<KsCycleStageKey, KsCycleStageState>, available: number, warmupMa200: boolean): KsCyclePoint {
  return {
    date, phase: "insufficient_data", direction: "neutral", score: 0, strength: 0,
    confirmCount: 0, availableStages: available as 0 | 1 | 2 | 3, inOrder: false,
    warmupMa200, isLiveBar: false, stages, divergences: [],
  };
}

/**
 * Классификация фазы и направления (ТЗ §2.4 п.2). Решение P2-6: Стадия 2
 * недоступна (stale/warmup) и v1 === v3 !== 0 → `*_working` (confirmCount = 2,
 * inOrder), не расхождение; дисконт × (availableStages / 3) уже в скоре.
 */
function classify(v1: KsCycleDir, v2: KsCycleDir, v3: KsCycleDir, a1: boolean, a2: boolean, s1Confirmed: KsCycleDir): { phase: KsCyclePhase; dirNum: KsCycleDir; inOrder: boolean } {
  const prefix = (dir: 1 | -1, level: "confirmed" | "working" | "early"): KsCyclePhase =>
    `${dir === 1 ? "easing" : "tightening"}_${level}`;
  const working = (dir: 1 | -1): { phase: KsCyclePhase; dirNum: KsCycleDir; inOrder: boolean } =>
    ({ phase: prefix(dir, "working"), dirNum: dir, inOrder: true });
  if (!a1) {
    if (v2 === 0 && v3 === 0) return { phase: "neutral", dirNum: 0, inOrder: true };
    if (v2 !== 0 && v2 === v3) return working(v2);
    return { phase: "divergence", dirNum: v2 !== 0 ? v2 : v3, inOrder: false };
  }
  if (v1 === 0) {
    if (v2 === 0 && v3 === 0) return { phase: "neutral", dirNum: 0, inOrder: true };
    return { phase: "divergence", dirNum: v2 !== 0 ? v2 : v3, inOrder: false };
  }
  const sign = v1 as 1 | -1;
  if (v2 === v1 && v3 === v1) return { phase: prefix(sign, "confirmed"), dirNum: v1, inOrder: true };
  if (v2 === v1 && v3 !== v1) return working(sign);
  if (v3 === v1 && v2 !== v1) return a2 ? { phase: "divergence", dirNum: v1, inOrder: false } : working(sign);
  const s1Active = s1Confirmed === v1;
  if (s1Active || (v2 === 0 && v3 === 0)) return { phase: prefix(sign, "early"), dirNum: v1, inOrder: true };
  return { phase: "divergence", dirNum: -v1 as KsCycleDir, inOrder: false };
}

/** Адресные коды расхождений (только по доступным стадиям), ТЗ §2.4 п.4. */
function divergenceCodes(stages: Record<KsCycleStageKey, KsCycleStageState>, available: boolean[], dirNum: KsCycleDir, confirmCount: number): KsCycleDivergenceCode[] {
  const a = available;
  const v1 = stages.zcyc.vote, v2 = stages.ksExpect.vote, v3 = stages.rgbi.vote;
  const codes: KsCycleDivergenceCode[] = [];
  if (a[0] && a[1] && v2 === dirNum && v1 !== dirNum) codes.push("ks_without_zcyc");
  if (a[1] && a[2] && v2 === dirNum && v3 !== dirNum) codes.push("ks_without_rgbi");
  if (a[1] && a[2] && v3 === dirNum && v2 !== dirNum) codes.push("rgbi_without_ks");
  const votes = [v1, v2, v3].filter((_, i) => a[i]);
  if (votes.includes(1) && votes.includes(-1)) codes.push("stage_conflict");
  if (confirmCount >= 2 && ((a[0] && v1 === dirNum && stages.zcyc.decelerating) || (a[1] && v2 === dirNum && stages.ksExpect.decelerating))) {
    codes.push("impulse_fading");
  }
  return codes;
}

/** Знакосогласованный монотонный скор, ТЗ §2.4 п.5. */
function scoreOf(stages: Record<KsCycleStageKey, KsCycleStageState>, available: boolean[], dirNum: KsCycleDir, inOrder: boolean, confirmCount: number, cfg: KsCycleConfig): { score: number; strength: number } {
  if (dirNum === 0) return { score: 0, strength: 0 };
  let alignedSum = 0;
  let oppWeight = 0;
  let activeWeight = 0;
  KS_CYCLE_STAGE_SPECS.forEach((spec, i) => {
    if (!available[i]) return;
    const stage = stages[spec.key];
    activeWeight += spec.weight;
    if (stage.vote === dirNum) alignedSum += spec.weight * Math.abs(stage.stageScore);
    else if (stage.vote === -dirNum) oppWeight += spec.weight;
  });
  const availableCount = available.filter(Boolean).length;
  if (availableCount === 2) alignedSum = (alignedSum / activeWeight) * (2 / 3);
  let mag = alignedSum * (1 - cfg.oppositionDamping * oppWeight);
  if (!inOrder) {
    mag *= cfg.outOfOrderPenalty;
    if (confirmCount === 1) mag = Math.min(mag, cfg.singleOutOfOrderCap);
  }
  const clamped = Math.min(1, Math.max(0, mag));
  const score = dirNum * clamped;
  const normalized = score === 0 ? 0 : score; // нормализация -0 → 0
  return { score: normalized, strength: Math.round(Math.abs(normalized) * 100) };
}

/** Агрегация одной точки каскада. */
function aggregatePoint(date: string, stages: Record<KsCycleStageKey, KsCycleStageState>, cfg: KsCycleConfig): KsCyclePoint {
  const flags = [stageIsAvailable(stages.zcyc), stageIsAvailable(stages.ksExpect), stageIsAvailable(stages.rgbi)];
  const availableStages = flags.filter(Boolean).length;
  const warmupMa200 = flags.some((on, i) => on && stages[KS_CYCLE_STAGE_SPECS[i]!.key].ma200 === null);
  if (availableStages < 2) return insufficientPoint(date, stages, availableStages, warmupMa200);
  const { phase, dirNum, inOrder } = classify(stages.zcyc.vote, stages.ksExpect.vote, stages.rgbi.vote, flags[0]!, flags[1]!, stages.zcyc.confirmedDir);
  const confirmCount = dirNum === 0 ? 0 : ([stages.zcyc.vote, stages.ksExpect.vote, stages.rgbi.vote].filter((v) => v === dirNum).length as 0 | 1 | 2 | 3);
  const direction = dirNum === 1 ? "easing" : dirNum === -1 ? "tightening" : "neutral";
  const divergences = dirNum === 0 ? [] : divergenceCodes(stages, flags, dirNum, confirmCount);
  const { score, strength } = scoreOf(stages, flags, dirNum, inOrder, confirmCount, cfg);
  return {
    date, phase, direction, score, strength, confirmCount,
    availableStages: availableStages as 2 | 3, inOrder, warmupMa200, isLiveBar: false, stages, divergences,
  };
}

/** Полный ряд каскада: санитизация → стадии → проекция → агрегация (0 look-ahead, KC6). */
export function computeKsCycleSeries(inputs: KsCycleInputs, cfg: KsCycleConfig = KS_CYCLE_DEFAULTS): KsCycleSeriesResult {
  const { bars, missing } = sanitizeInputs(inputs);
  const masterDates = masterAxis(bars);
  if (masterDates.length === 0) return { points: [], latest: null, missingTickers: missing };
  const states = {} as Record<KsCycleStageKey, KsCycleStageState[]>;
  for (const spec of KS_CYCLE_STAGE_SPECS) {
    states[spec.key] = projectStageToDates(spec, computeStageSeries(spec, bars[spec.key], cfg), bars[spec.key], masterDates, cfg);
  }
  const points: KsCyclePoint[] = [];
  for (let i = 0; i < masterDates.length; i += 1) {
    const stages = {
      zcyc: states.zcyc[i]!, ksExpect: states.ksExpect[i]!, rgbi: states.rgbi[i]!,
    } as Record<KsCycleStageKey, KsCycleStageState>;
    points.push(aggregatePoint(masterDates[i]!, stages, cfg));
  }
  return { points, latest: points.at(-1) ?? null, missingTickers: missing };
}

/** Каузальный as-of по дневным точкам с проверкой лага. */
function alignDaily(assetCandles: ReadonlyArray<{ date: string }>, points: readonly KsCyclePoint[], maxLagDays: number): Array<KsCyclePoint | null> {
  const out: Array<KsCyclePoint | null> = [];
  let j = -1;
  for (const candle of assetCandles) {
    while (j + 1 < points.length && points[j + 1]!.date <= candle.date) j += 1;
    const src = j >= 0 ? points[j] : undefined;
    if (!src) { out.push(null); continue; }
    const lag = (Date.parse(`${candle.date}T00:00:00Z`) - Date.parse(`${src.date}T00:00:00Z`)) / MS_PER_DAY;
    // Дата бара = дата свечи (дни без публикации КБД подтягиваются as-of, как у «Ожидания КС»).
    out.push(lag <= maxLagDays ? { ...src, date: candle.date } : null);
  }
  return out;
}

/** Ветка W/M/Y: группировка по bucketKey, в бакете остаётся последний торговый день. */
function alignBucketed(assetCandles: ReadonlyArray<{ date: string }>, points: readonly KsCyclePoint[], tf: ChartTimeframe): Array<KsCyclePoint | null> {
  const byBucket = new Map<string, KsCyclePoint>();
  for (const point of points) {
    const key = bucketKey(point.date, tf);
    if (key !== null) byBucket.set(key, point);
  }
  return assetCandles.map((candle) => {
    const src = byBucket.get(bucketKey(candle.date, tf) ?? candle.date);
    return src ? { ...src, date: candle.date } : null;
  });
}

/** Выравнивание 1:1 с барами графика любого тикера/ТФ (null = нет данных/устарело). */
export function alignKsCycleToCandles(
  assetCandles: ReadonlyArray<{ date: string }>,
  cyclePoints: readonly KsCyclePoint[],
  tf: ChartTimeframe,
  maxLagDays = KS_CYCLE_DEFAULTS.maxAlignLagDays,
): Array<KsCyclePoint | null> {
  if (assetCandles.length === 0) return [];
  if (cyclePoints.length === 0) return assetCandles.map(() => null);
  return tf === "D" ? alignDaily(assetCandles, cyclePoints, maxLagDays) : alignBucketed(assetCandles, cyclePoints, tf);
}

/** Понедельник ISO-недели даты. */
function mondayOf(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  const offset = (parsed.getUTCDay() + 6) % 7;
  return new Date(parsed.getTime() - offset * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Точечный каузальный поиск точки на дату бара (D: лаг ≤ maxLagDays; W: окно Пн±; M/Y: бакет). */
export function lookupKsCycleAtDate(
  points: readonly KsCyclePoint[],
  barDate: string,
  tf: ChartTimeframe,
  maxLagDays = KS_CYCLE_DEFAULTS.maxAlignLagDays,
): KsCyclePoint | null {
  if (tf === "D") {
    let found: KsCyclePoint | null = null;
    for (const point of points) {
      if (point.date > barDate) break;
      const lag = (Date.parse(`${barDate}T00:00:00Z`) - Date.parse(`${point.date}T00:00:00Z`)) / MS_PER_DAY;
      if (lag <= maxLagDays) found = point;
    }
    return found;
  }
  if (tf === "W") {
    const monday = mondayOf(barDate);
    const windowStart = new Date(Date.parse(`${monday}T00:00:00Z`) - 3 * MS_PER_DAY).toISOString().slice(0, 10);
    const windowEnd = new Date(Date.parse(`${monday}T00:00:00Z`) + 4 * MS_PER_DAY).toISOString().slice(0, 10);
    let found: KsCyclePoint | null = null;
    for (const point of points) {
      if (point.date < windowStart) continue;
      if (point.date > windowEnd) break;
      found = point; // последний в окне [Пн−3 .. Пн+4], weekend-бары Пн+5/+6 отсечены
    }
    return found;
  }
  const key = bucketKey(barDate, tf);
  let found: KsCyclePoint | null = null;
  for (const point of points) {
    if (bucketKey(point.date, tf) === key) found = point;
  }
  return found;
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
 * на последнем закрытом баре — фаза каскада/vote/confirmCount/inOrder/divergences
 * инвариантны к интрадей-тикам; обновляются только числовые поля и величина
 * stageScore (знак неизменен). Невалидный/старый бар возвращает baseResult.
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
  const liveStages = { ...lastPoint.stages, rgbi: frozen };
  // Агрегат точки каскада пересчитывается от замороженных голосов rgbi: при replace
  // (live-дата = дата последнего бара RGBI) поля совпадают с базой; при append
  // (live-дата новее последней даты RGBI) стадии zcyc/ksExpect берутся as-of живой
  // даты и могут отличаться от базы, если ЦБ опубликовал наблюдение новее мастер-оси
  // (это не интрадей-мигание: структурный статус rgbi заморожен).
  const livePoint: KsCyclePoint = { ...aggregatePoint(lastPoint.date, liveStages, cfg), isLiveBar: true };
  return { ...merged, points: [...merged.points.slice(0, -1), livePoint], latest: livePoint };
}

/** Тикер стадии по ключу (для загрузчика useChartKsCycle). */
export function ksCycleTickerOf(key: KsCycleStageKey): string {
  return ksCycleStageSpec(key).ticker;
}
