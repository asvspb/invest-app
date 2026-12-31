/**
 * @fileoverview GLI Этап G2: константы и контракты трёхконтурного ансамбля
 * золота — честный список допуска G1, статусы «Не знаю», метрики OOS,
 * вклады Шепли, HAR-RV-X и форма payload `GET /api/gli/forecast`.
 * docs/ai/spec-gli-stage2.md §2.3. Все русские подписи — под regex-замок тона.
 */

import { GLI_CONTOUR_LABELS_RU as GLI_CONTOUR_LABELS_RU_G2 } from "./gli-types";
import type { GliCandidateId, GliContourId, GliHorizonDays, GliSubindexId, GliZoneId } from "./gli-types";

export const GLI_CONTOURS = ["market_short", "intermarket_mid", "macro_long"] as const;

/** Нулевые OOS-метрики — SSOT для пустых контуров/горизонтов и graceful-пейлоада. */
export function emptyGliOosMetrics(): GliOosMetrics {
  return {
    oosCount: 0, effectiveN: 0, oosRmseAr: 0, oosRmseModel: 0, oosRmseRatio: 1,
    dmTStatVsAr: 0, dmPValueOneSided: 1, brierModel: 0, brierClimatology: 0,
    brierSkillScore: 0, directionalHitRate: 0, conformalCoverage80: 0, netReturnAnn: 0,
    gatePassed: false,
  };
}
export type { GliContourId, GliHorizonDays };
import type { MetalsChannelId } from "./metals-channels";

/** Честный результат гейта G1 (beatsGoldAr === true) — единственный внешний фактор. */
export const GLI_ADMITTED_CANDIDATES: readonly GliCandidateId[] = ["ust_slope_10y2y"];

/** Допущенные внешние факторы по контурам; пустые контуры честно abstain. */
export const GLI_ADMITTED_EXOGENOUS_BY_CONTOUR: Readonly<Record<GliContourId, readonly GliCandidateId[]>> = {
  market_short: [],
  intermarket_mid: [],
  macro_long: ["ust_slope_10y2y"],
};

export const GLI_CONTOUR_PRIMARY_HORIZON: Readonly<Record<GliContourId, GliHorizonDays>> = {
  market_short: 5,
  intermarket_mid: 20,
  macro_long: 20,
};

/** 5 торговых лет — полный цикл ставки ФРС и кривой UST. */
export const GLI_HALF_LIFE_DAYS = 1260;
export const GLI_RIDGE_ALPHA_GRID = [0.02, 0.10, 0.50, 2.0] as const;
export const GLI_FALLBACK_ALPHA = 0.25;
export const GLI_MIN_TRAIN_ROWS = 180;
export const GLI_MIN_OOS_POST2022 = 120;
/** Односторонний p < 0.05 победы над Gold-AR(4) на срезе post_2022. */
export const GLI_DM_GATE_MAX_T = -1.645;
/** 0.10% биржевой round-trip для базового гейта издержек и long-only позиции. */
export const GLI_EXCHANGE_HURDLE_LOG = 0.001;
/** Нейтральная полоса вероятности 46%..54% и множитель SE в гейте издержек. */
export const GLI_ABSTAIN_PROB_BAND = 0.04;
export const GLI_ABSTAIN_SE_MULT = 0.5;
/** GLI_t = 100 · tanh(z_ens / 1.6) — ковариационно-нормированная оценка. */
export const GLI_TANH_DIVISOR = 1.6;
/** 1 полупериод EWMA суверенной премии после null-разрыва. */
export const GLI_SOVEREIGN_WARMUP_BARS = 63;
export const GLI_VOL_COMPRESSION_RATIO = 0.80;
export const GLI_VOL_EXPANSION_RATIO = 1.25;
/** Откат live-якоря: не глубже 5 торговых дней. */
export const GLI_LIVE_ANCHOR_LOOKBACK = 5;

export type GliDirectionalStatus = "above_baseline" | "below_baseline" | "neutral_abstain";

/** Основные горизонты витрины G2 (торг. дней). */
export const GLI_HORIZONS_G2 = [1, 5, 20, 63] as const;

export type GliAbstainReason =
  | "no_admitted_exogenous"
  | "insufficient_features"
  | "insufficient_oos"
  | "oos_gate_failed"
  | "prob_band"
  | "below_cost_hurdle";

export type GliVolRegimeId = "compression" | "normal" | "expansion";

export interface GliOosMetrics {
  oosCount: number;
  effectiveN: number;
  oosRmseAr: number;
  oosRmseModel: number;
  oosRmseRatio: number;
  dmTStatVsAr: number;
  dmPValueOneSided: number;
  brierModel: number;
  brierClimatology: number;
  brierSkillScore: number;
  directionalHitRate: number;
  conformalCoverage80: number;
  netReturnAnn: number;
  gatePassed: boolean;
}

export interface GliShapleyDriver {
  factorId: string;
  labelRu: string;
  shapleyLog: number;
  zValue: number;
}

export interface GliVolatilityForecast {
  modelUsed: "har_rv" | "har_rv_x";
  annualVolForecast: number;
  horizonVolLog: number;
  atr15LogThreshold: number;
  bigMoveProb: number;
  ratio5to20: number;
  regime: GliVolRegimeId;
  regimeLabelRu: string;
}

export interface GliContourSummary {
  contour: GliContourId;
  labelRu: string;
  primaryHorizonDays: GliHorizonDays;
  admittedExogenousIds: readonly string[];
  status: GliDirectionalStatus;
  abstainReasons: GliAbstainReason[];
  pointLog: number | null;
  probUp: number | null;
  standardizedSignal: number | null;
  oosPost2022: GliOosMetrics;
  topDrivers: GliShapleyDriver[];
}

export interface GliHorizonForecast {
  horizonDays: GliHorizonDays;
  status: GliDirectionalStatus;
  abstainReasons: GliAbstainReason[];
  pointLog: number | null;
  p10Log: number | null;
  p50Log: number | null;
  p90Log: number | null;
  probUp: number | null;
  seOosLog: number | null;
  expectedMovePct: number | null;
  channelCovers: Record<MetalsChannelId, boolean>;
  volatility: GliVolatilityForecast;
  topDrivers: GliShapleyDriver[];
  invalidationRu: string;
  oosPost2022: GliOosMetrics;
  oosFull: GliOosMetrics;
  selectedAlpha: number | null;
}

export interface GliForecastPayload {
  asOf: string | null;
  lastCloseUsd: number | null;
  generatedAt: string;
  ensemble: {
    gliScore: number | null;
    zoneId: GliZoneId;
    zoneLabelRu: string;
    activeContourCount: number;
    totalContourCount: 3;
    covarianceNormFactor: number | null;
  };
  descriptiveState: {
    subindices: Record<GliSubindexId, number | null>;
    sovereignPremium: { zScore: number | null; ewmaStreakBars: number; warmupComplete: boolean };
  };
  contours: Record<GliContourId, GliContourSummary>;
  horizons: Record<GliHorizonDays, GliHorizonForecast>;
  datasetSummary: {
    goldBarsCount: number;
    availableCandidates: number;
    totalCandidates: 20;
    vintagesSynced: boolean;
    admittedCandidates: readonly GliCandidateId[];
  };
  disclaimer: string;
}



export const GLI_VOL_REGIME_LABELS_RU: Record<GliVolRegimeId, string> = {
  compression: "Сжатие волатильности",
  normal: "Нормальный режим волатильности",
  expansion: "Расширение волатильности",
};

export const GLI_STATUS_LABELS_RU: Record<GliDirectionalStatus, string> = {
  above_baseline: "Выше авторегрессионной базы",
  below_baseline: "Ниже авторегрессионной базы",
  neutral_abstain: "Нейтральная зона / нет статистического преимущества",
};

export const GLI_DISCLAIMER_G2 =
  "Ансамбль GLI — статистическая витрина связей рядов золота; статусы и зоны "
  + "описывают исторические зависимости, не являются инвестиционной рекомендацией "
  + "и не означают оценку активов или прогноз цены конкретного инструмента.";

export const GLI_GOLD_AR_FACTOR_ID = "gold_ar_momentum";
export const GLI_GOLD_AR_FACTOR_LABEL_RU = "Собственный импульс золота AR(1/5/20/63)";

/** Плоский массив строк витрины G2 для regex-аудита тона (GL-T17).
 *  GLI_DISCLAIMER_G2 намеренно НЕ входит: юридический дисклеймер содержит
 *  оборот «не являются инвестиционной рекомендацией» и проверяется отдельно
 *  (GL-T17, исключение дисклеймера из tone-замка — как в RMLI). */
export const GLI_G2_UI_STRINGS_FOR_AUDIT: readonly string[] = [
  ...Object.values(GLI_CONTOUR_LABELS_RU_G2),
  ...Object.values(GLI_VOL_REGIME_LABELS_RU),
  ...Object.values(GLI_STATUS_LABELS_RU),
  GLI_GOLD_AR_FACTOR_LABEL_RU,
];
