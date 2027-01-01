/**
 * @fileoverview Контракты комплексного опережающего индикатора цикла КС (каскад
 * 1→2→3: кривая КБД → доходность ОФЗ 1Y → подтверждение деньгами в ОФЗ). Только типы,
 * константы и спецификации стадий — расчёт в ks-cycle-math.ts / ks-cycle-indicator.ts,
 * выравнивание/живой бар в ks-cycle-align.ts.
 */

export type KsCycleStageKey = "zcyc" | "ksExpect" | "rgbi";

/** +1 = к смягчению (снижение КС), -1 = к ужесточению, 0 = флэт. */
export type KsCycleDir = -1 | 0 | 1;

export type KsCycleDirectionLabel = "easing" | "tightening" | "neutral";

export type KsCycleStagePhase =
  | "early_turn"       // подтверждённый перелом наклона, значение ещё по старую сторону MA200 (или в нейтральной полосе)
  | "confirmed_trend"  // подтверждённый наклон и выход на ту же сторону MA200
  | "holding"          // наклон ушёл во флэт, уровень удерживает сторону последнего тренда за MA200
  | "neutral"          // флэт без удержания тренда
  | "stale"            // ряд устарел > maxAlignLagDays или отсутствует на дате
  | "warmup";          // < minBarsSlope баров

export type KsCyclePhase =
  | "easing_confirmed"
  | "easing_working"
  | "easing_early"
  | "tightening_confirmed"
  | "tightening_working"
  | "tightening_early"
  | "divergence"
  | "neutral"
  | "insufficient_data";

export type KsCycleDivergenceCode =
  | "ks_without_zcyc"
  | "ks_without_rgbi"
  | "rgbi_without_ks"
  | "stage_conflict"
  | "anchor_veto"
  | "impulse_fading";

export interface KsCycleDailyBar { date: string; close: number }

export interface KsCycleInputs {
  /** SYN:ZCYC_10Y2Y (RU10Y − RU02Y), сырой неинвертированный ряд. */
  zcyc: readonly KsCycleDailyBar[];
  /** RU01Y — доходность ОФЗ 1Y, чистый ряд Стадии 2 (без −KEYRATE). */
  ru01y?: readonly KsCycleDailyBar[];
  /** @deprecated алиас v1 (Стадия 2 = ru01y ?? ksExpect ?? []); удаляется в Коммите B. */
  ksExpect?: readonly KsCycleDailyBar[];
  /** RGBI (ценовой индекс ОФЗ-ПД). */
  rgbi: readonly KsCycleDailyBar[];
  /** KEYRATE — ключевая ставка ЦБ (якорь ksSpreadPp); пусто/нет = якорь выключен. */
  keyRate?: readonly KsCycleDailyBar[];
}

export interface KsCycleConfig {
  maPeriod: number;
  slopeWindow: number;
  noiseWindow: number;
  accelLag: number;
  extremumWindow: number;
  confirmBars: number;
  turnFreshBars: number;
  maxAlignLagDays: number;
  minBarsSlope: number;
  noiseMult: number;
  hysteresisExitRatio: number;
  outOfOrderPenalty: number;
  singleOutOfOrderCap: number;
  oppositionDamping: number;
  /** Порог якоря уровня |RU01Y − КС| (п.п.): запрет направленной фазы при превышении. */
  anchorVetoThresholdPp: number;
  /** Кап |score| точки с anchorVeto. */
  anchorVetoScoreCap: number;
  /** Максимальный календарный лаг наблюдения KEYRATE для якоря. */
  maxKeyRateLagDays: number;
  /** Тикер ряда ключевой ставки (якорь). */
  keyRateTicker: string;
  /** 0 = График (obsDate <= d), 1 = бэктест (строго obsDate < d). */
  causalOffsetDays: 0 | 1;
}

export interface KsCycleStageSpec {
  key: KsCycleStageKey;
  ticker: string;
  order: 1 | 2 | 3;
  /** Полярность ряда: +1 = рост значения к смягчению, -1 = падение значения к смягчению. */
  easingSign: 1 | -1;
  /** true = ряд лог-шкалы (RGBI: 100·ln(close)). */
  logScale: boolean;
  weight: number;
  levelDeadband: number;
  slopeEnterFloor: number;
}

export interface KsCycleStageState {
  key: KsCycleStageKey;
  order: 1 | 2 | 3;
  /** Дата наблюдения на собственной сетке стадии (null = нет наблюдения на дату). */
  obsDate: string | null;
  /** Календарный лаг (дней) от obsDate до даты мастер-оси; null = нет наблюдения. */
  lagDays: number | null;
  /** Сырое значение ряда (close), п.п. или пункты индекса. */
  rawValue: number | null;
  ma200: number | null;
  /** close − MA200 (п.п.) или (close/MA200 − 1)·100 (%). */
  levelDev: number | null;
  /** levelDev в оси смягчения (easingSign · levelDev). */
  levelEasing: number | null;
  levelDir: KsCycleDir;
  /** Каузальный OLS-наклон за окно, ось смягчения (п.п. или % за slopeWindow баров). */
  slope20: number | null;
  /** Порог входа thetaEnter на этой дате. */
  thresholdEnter: number | null;
  confirmedDir: KsCycleDir;
  vote: KsCycleDir;
  /** Знакосогласованный вклад стадии ∈ [-1..+1]. */
  stageScore: number;
  phase: KsCycleStagePhase;
  isTurn: boolean;
  isEarlyBeforeMa200: boolean;
  decelerating: boolean;
}

export interface KsCyclePoint {
  date: string;
  phase: KsCyclePhase;
  direction: KsCycleDirectionLabel;
  /** Знакосогласованный монотонный скор ∈ [-1..+1] (0 = нейтраль/недостаток данных). */
  score: number;
  /** Сила |score|·100, целое 0..100. */
  strength: number;
  confirmCount: 0 | 1 | 2 | 3;
  availableStages: 0 | 1 | 2 | 3;
  /** true = каскад соблюдает порядок 1→2→3. */
  inOrder: boolean;
  /** true = хотя бы у одной доступной стадии ещё нет MA200 (< maPeriod баров). */
  warmupMa200: boolean;
  isLiveBar: boolean;
  stages: Record<KsCycleStageKey, KsCycleStageState>;
  divergences: KsCycleDivergenceCode[];
  /**
   * Якорь уровня: RU01Y − KEYRATE на дату d (п.п.); null/undefined = нет fresh
   * KEYRATE/RU01Y. Опционально: продовые точки заполняет агрегатор.
   */
  ksSpreadPp?: number | null;
  /** true = экономический якорь перевёл направленную фазу в divergence. */
  anchorVeto?: boolean;
}

export interface KsCycleSeriesResult {
  points: KsCyclePoint[];
  latest: KsCyclePoint | null;
  missingTickers: string[];
}

export interface KsCycleLiveBar { date: string; close: number }

/** Тикер ряда ключевой ставки (якорь ksSpreadPp). */
export const KS_CYCLE_KEY_RATE_TICKER = "KEYRATE";

/** Параметры по умолчанию (ТЗ §2.1): единое окно актуальности РФ = 14 кал. дней. */
export const KS_CYCLE_DEFAULTS: KsCycleConfig = {
  maPeriod: 200,
  slopeWindow: 20,
  noiseWindow: 60,
  accelLag: 10,
  extremumWindow: 60,
  confirmBars: 3,
  turnFreshBars: 40,
  maxAlignLagDays: 14,
  minBarsSlope: 25,
  noiseMult: 1.0,
  hysteresisExitRatio: 0.5,
  outOfOrderPenalty: 0.55,
  singleOutOfOrderCap: 0.35,
  oppositionDamping: 0.25,
  anchorVetoThresholdPp: 1.0,
  anchorVetoScoreCap: 0.45,
  maxKeyRateLagDays: 65,
  keyRateTicker: KS_CYCLE_KEY_RATE_TICKER,
  causalOffsetDays: 0,
};

/** Спецификации трёх стадий каскада (порядок 1→2→3 фиксирован). */
export const KS_CYCLE_STAGE_SPECS: readonly KsCycleStageSpec[] = [
  {
    key: "zcyc", ticker: "SYN:ZCYC_10Y2Y", order: 1, easingSign: 1, logScale: false,
    weight: 0.30, levelDeadband: 0.15, slopeEnterFloor: 0.20,
  },
  {
    key: "ksExpect", ticker: "RU01Y", order: 2, easingSign: -1, logScale: false,
    weight: 0.40, levelDeadband: 0.15, slopeEnterFloor: 0.25,
  },
  {
    key: "rgbi", ticker: "RGBI", order: 3, easingSign: 1, logScale: true,
    weight: 0.30, levelDeadband: 0.50, slopeEnterFloor: 0.80,
  },
];

/** Спецификация стадии по ключу. */
export function ksCycleStageSpec(key: KsCycleStageKey): KsCycleStageSpec {
  return KS_CYCLE_STAGE_SPECS.find((spec) => spec.key === key)!;
}
