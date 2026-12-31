/**
 * @fileoverview RMLI Этап R2: контракты Уровня 1 (макросостояние RMLI_t) и
 * Уровня 2 (Time-Decayed Ridge + Split Conformal + гейт «Не знаю»).
 * Все константы именованные; все русские тексты строго нейтральны
 * (regex-замок RM-T7: 0 торговых глаголов).
 */

import type {
  RmliCoreFactorId,
  RmliDiagnosticTargetId,
  RmliHorizonDays,
  RmliMarketId,
} from "./rmli-types";

/** Полупериод затухания весов обучения: 2 торговых года (решение В5=5а). */
export const RMLI_HALF_LIFE_DAYS = 504;

/** Сетка регуляризации Ridge на нормированной взвешенной ковариации. */
export const RMLI_RIDGE_ALPHA_GRID = [0.05, 0.25, 1.0, 4.0, 16.0] as const;

/** Консервативная регуляризация, если на внутреннем CV не хватает строк. */
export const RMLI_FALLBACK_ALPHA = 4.0;

/** Минимум совместных строк train-окна для обучения Ridge. */
export const RMLI_MIN_TRAIN_ROWS = 180;

/** Минимальная доля не-null значений фичи в train-окне для включения. */
export const RMLI_MIN_FEATURE_COVERAGE = 0.6;

/** Минимум активных фич в точке прогноза. */
export const RMLI_MIN_ACTIVE_FEATURES = 4;

/** Минимум OOS-точек >= 2023-01-01 для прод-допуска. */
export const RMLI_MIN_OOS_POST2022 = 40;

/** Нейтральная зона вероятности: |P − 0.5| < 0.08 → 42%–58%. */
export const RMLI_ABSTAIN_PROB_BAND = 0.08;

/** κ = 0.5 в пороге издержек |point| <= cost + κ·seOos. */
export const RMLI_ABSTAIN_SE_MULT = 0.5;

/** Байесовское сжатие вероятности к 0.5 при малом N_eff. */
export const RMLI_PROB_PRIOR_NEFF = 8;

/** Двусторонний 80%-й конформный интервал [P10..P90]. */
export const RMLI_CONFORMAL_ALPHA = 0.2;

export type RmliTxMarketId = RmliMarketId | RmliDiagnosticTargetId;

/** Издержки круговорота по рынкам, лог-доля на круг. */
export const RMLI_TX_COST_BY_MARKET: Readonly<Record<RmliTxMarketId, number>> = {
  imoex_tr: 0.002,
  ofz_tr: 0.0025,
  cny_rub: 0.0025,
  xau_rub: 0.004,
  corp_credit: 0.005,
  money_market: 0.001,
  export_vs_domestic: 0.004,
};

export type RmliBlockId = "A" | "B" | "C" | "D" | "E" | "F";

export const RMLI_BLOCKS: readonly RmliBlockId[] = ["A", "B", "C", "D", "E", "F"];

/** Строго нейтральный статус: никаких buy/sell. */
export type RmliSignalStatus = "above_cash" | "below_cash" | "abstain";

export type RmliAbstainReason =
  | "insufficient_factors"
  | "insufficient_oos"
  | "oos_gate_failed"
  | "prob_band"
  | "below_cost_hurdle";

export type RmliGateReasonId = RmliAbstainReason | "brier_not_skillful" | "net_not_positive" | "gate_passed";

/** Русские подписи режимов макрофона (0 торговых глаголов — RM-T7). */
export const RMLI_REGIME_LABELS_RU: Readonly<Record<string, string>> = {
  soft: "Мягкий макрофон / приток ликвидности",
  moderate_soft: "Умеренно благоприятный макрофон",
  neutral: "Нейтральный / смешанный макрофон",
  moderate_hard: "Умеренно жёсткий макрофон",
  hard: "Жёсткий макрофон / сжатие ликвидности",
  insufficient: "Недостаточно данных для оценки макрофона",
};

/** Русские подписи причин статуса и исходов гейта (0 торговых глаголов — RM-T7). */
export const RMLI_GATE_REASONS_RU: Readonly<Record<RmliGateReasonId, string>> = {
  insufficient_factors: "Недостаточно доступных факторов для оценки",
  insufficient_oos: "Недостаточно вне выборочных наблюдений после 2023 года",
  oos_gate_failed: "Вне выборочная проверка после 2023 года не пройдена",
  prob_band: "Вероятностная оценка в нейтральной зоне",
  below_cost_hurdle: "Ожидаемое отклонение не превышает издержки и неопределённость",
  brier_not_skillful: "Качество по Brier не превышает климатологию",
  net_not_positive: "Чистая избыточная доходность после издержек неположительна",
  gate_passed: "Проверка после 2023 года пройдена",
};

export interface RmliMacroState {
  asOf: string;
  rmliScore: number | null;
  regimeLabelRu: string;
  blocks: Record<RmliBlockId, number | null>;
  activeFactors: number; totalFactors: number;
  /** P2-1 R2: честные счётчики блоков — доступно / всего (6). */
  activeBlocks: number; totalBlocks: number;
  factorZScores: Record<string, number | null>;
}

export interface RmliFeatureColumn {
  id: string;
  factorId: RmliCoreFactorId | "ofz_inversion_hinge" | "extended_candidate";
  labelRu: string;
  values: Array<number | null>;
}

export interface RmliFactorContribution {
  factorId: string; labelRu: string;
  zValue: number; beta: number; contributionLog: number;
}

export interface RmliOosMetrics {
  oosCount: number; effectiveN: number;
  maeModel: number | null; maeZeroExcess: number | null;
  brierModel: number | null; brierClimatology: number | null; brierSkillScore: number | null;
  directionalHitRate: number | null; netExcessReturnAnn: number | null; conformalCoverage80: number | null;
  gatePassed: boolean; gateReason: string;
}

export interface RmliMarketForecast {
  market: RmliTxMarketId;
  horizonDays: RmliHorizonDays;
  status: RmliSignalStatus;
  abstainReasons: RmliAbstainReason[];
  pointExcessLog: number | null;
  p10ExcessLog: number | null; p50ExcessLog: number | null; p90ExcessLog: number | null;
  probAboveCash: number | null; seOosLog: number | null; txCostLog: number;
  topDrivers: RmliFactorContribution[];
  /** Метрики на срезах: строго post-2023 и все OOS-точки. */
  oosPost2022: RmliOosMetrics; oosFull: RmliOosMetrics;
  selectedAlpha: number | null; activeFeatureCount: number;
}

export interface RmliForecastPayload {
  asOf: string;
  generatedAt: string;
  macroState: RmliMacroState;
  horizons: Record<RmliHorizonDays, RmliMarketForecast[]>;
  datasetSummary: { availableFactors: number; totalFactors: number; vintageSeeded: boolean };
  disclaimer: string;
}
