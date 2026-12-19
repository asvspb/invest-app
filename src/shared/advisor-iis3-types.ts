/**
 * @fileoverview Типы, дефолтный конфиг и референсные составы «Сценарии ИИС-3»
 * (вкладка Советника). Pure data contracts, no DOM.
 * Данные ОФЗ — MOEX ISS MARKETPRICE/ACCRUEDINT на 17.12.2026 (Шаг 0 ТЗ).
 */

import type { BondCouponItem } from "./bond-moex";
import type { Iis3TermStatus } from "./advisor-types";
import type { FloaterBenchmark } from "./floater-benchmark";
import { DEFAULT_KEY_RATE_POINTS, type KeyRateCurve, type KeyRateForecastPoint } from "./key-rate-curve";

export type Iis3AssetKind = "rub_bond" | "fx_bond" | "gold_etf" | "gold_spot" | "fx_spot";
export type Iis3Currency = "RUB" | "USD" | "CNY" | "EUR";

export interface Iis3InstrumentInput {
  id: string;
  name: string;
  kind: Iis3AssetKind;
  currency: Iis3Currency;
  faceValue: number;
  pricePercent: number;
  /** НКД на одну бумагу в рублях (ISS ACCRUEDINT при CURRENCYID=SUR). */
  accruedIntRub: number;
  couponPercent: number | null;
  couponPeriodDays: number | null;
  matDate: string | null;
  offerDate?: string | null;
  currentYtmPercent?: number | null;
  coupons?: BondCouponItem[];
  hasAmortization?: boolean;
  hasUnknownCoupons?: boolean;
  terPercent?: number | null;
  /** Модель купона; отсутствие = фиксированный купон.
   * "floating_unsupported" — флоатер, не моделируемый в v1 (корпоративный выпуск, старые ОФЗ-ПК). */
  couponModel?: "fixed" | "floating" | "floating_unsupported";
  nextCouponDate?: string | null;
  /** Даты всех купонов ISS (включая неизвестные суммы) — календарь флоатера по фактам. */
  couponDates?: string[];
  /** Бенчмарк флоатера из ISS description (KEY_RATE = КС ЦБ, RUONIA). */
  floaterBenchmark?: FloaterBenchmark | null;
  /** ISS COUPON_BENCHMARK_SPREAD, п.п. (null — старое сохранение / не флоатер). */
  floaterSpreadPp?: number | null;
}

export interface Iis3Leg extends Iis3InstrumentInput {
  amountRub: number;
}

export interface Iis3Portfolio {
  id: string;
  name: string;
  legs: Iis3Leg[];
}

export interface Iis3StressBranch {
  id: string;
  labelRu: string;
  cbrRatePct: number;
  exitYtmPct: number;
  enabled: boolean;
}

export interface Iis3MacroParams {
  usdCagrPct: number;
  cnyCagrPct: number;
  eurCagrPct: number;
  goldUsdCagrPct: number;
  fxSpotUsdRub: number;
  fxSpotCnyRub: number;
  fxSpotEurRub: number;
}

/** Опциональная ветка «Прогноз КС» (Этап 3): не заменяет стресс-сетку 8%/18%. */
export interface Iis3ForecastBranch {
  enabled: boolean;
  /** Спред выхода к точечной КС на горизонте, п.п. */
  spreadPp: number;
  points: readonly KeyRateForecastPoint[];
  /** Стартовая КС ЦБ (t=0), %; не задано — дефолт ветки прогноза. */
  spotPercent?: number;
}

export interface Iis3ScenarioConfig {
  capitalRub: number;
  horizonYears: number;
  iisOpenYear: number;
  annualContributionRub: number;
  contributionRatePct: 13 | 15;
  cbrLowPct: number;
  cbrHighPct: number;
  terminalSpreadsPp: number[];
  stressBranch: Iis3StressBranch;
  includeStressInStats: boolean;
  macro: Iis3MacroParams;
  forecastBranch?: Iis3ForecastBranch;
}

export interface Iis3Scenario {
  id: string;
  labelRu: string;
  cbrRatePct: number;
  spreadPp: number;
  exitYtmPct: number;
  isStress: boolean;
  isLowRate: boolean;
  /** Кривая прогноза КС (только для столбца «Прогноз КС»). */
  forecastCurve?: KeyRateCurve;
}

export interface Iis3GoldEtfAlternative {
  secid: string;
  nameRu: string;
  /** Модельный ориентир TER, % годовых — сверять по факту отчёта БПИФ. */
  terPercent: number;
}

/** БПИФ золота TQBR, допустимые на ИИС-3 (GLDRUB_TOM на ИИС-3 запрещён). */
export const IIS3_GOLD_ETF_ALTERNATIVES: readonly Iis3GoldEtfAlternative[] = [
  { secid: "GOLD", nameRu: "ВИМ Золото", terPercent: 0.66 },
  { secid: "TGLD", nameRu: "Т-Капитал Золото", terPercent: 0.69 },
  { secid: "SBGD", nameRu: "Первая — Доступное золото", terPercent: 0.75 },
  { secid: "AKGD", nameRu: "Альфа-Капитал Золото", terPercent: 0.66 },
];

export interface Iis3TaxResult {
  term: Iis3TermStatus;
  profitRub: number;
  taxRub: number;
  regularTaxRub: number;
  savedByExitExemptionRub: number;
  savedByContributionDeductionRub: number;
  capExceeded: boolean;
  iisExempt: boolean;
  warningRu: string | null;
}

export interface Iis3PortfolioOutcome {
  scenarioId: string;
  labelRu: string;
  isStress: boolean;
  cbrRatePct: number;
  exitYtmPct: number;
  grossTerminalRub: number;
  tax: Iis3TaxResult;
  netTerminalRub: number;
  cagrPct: number;
}

export interface Iis3PortfolioStats {
  worstNetRub: number;
  averageNetRub: number;
  bestNetRub: number;
  spreadRub: number;
  worstCagrPct: number;
  averageCagrPct: number;
  bestCagrPct: number;
  spreadCagrPp: number;
  worstScenarioId: string;
  bestScenarioId: string;
}

export interface Iis3SuggestedReplacement {
  secid: string;
  nameRu: string;
  kind: Iis3AssetKind;
  currency: Iis3Currency;
  terPercent: number;
}

export interface Iis3EligibilityIssue {
  legId: string;
  severity: "error" | "warning";
  code: "gold_spot" | "fx_spot" | "offer_before_maturity" | "amortization";
  messageRu: string;
  suggestedReplacement?: Iis3SuggestedReplacement;
}

export interface Iis3EligibilityResult {
  errors: Iis3EligibilityIssue[];
  warnings: Iis3EligibilityIssue[];
  isEligible: boolean;
}

export interface Iis3PortfolioEvaluation {
  portfolioId: string;
  name: string;
  capitalRub: number;
  outcomes: Iis3PortfolioOutcome[];
  stats: Iis3PortfolioStats;
  eligibility: Iis3EligibilityResult;
}

export interface Iis3Ranking {
  maximinId: string;
  maxAverageId: string;
  minSpreadId: string;
}

export interface Iis3ComparisonResult {
  buyDate: string;
  endDate: string;
  scenarios: Iis3Scenario[];
  evaluations: Iis3PortfolioEvaluation[];
  ranking: Iis3Ranking;
}

export const DEFAULT_IIS3_SCENARIO_CONFIG: Iis3ScenarioConfig = {
  capitalRub: 20_000_000,
  horizonYears: 5,
  iisOpenYear: 2026,
  annualContributionRub: 400_000,
  contributionRatePct: 13,
  cbrLowPct: 8,
  cbrHighPct: 18,
  terminalSpreadsPp: [0, 1, 2, 3],
  stressBranch: {
    id: "curve_decouple",
    labelRu: "Кривая не следует",
    cbrRatePct: 8,
    exitYtmPct: 18,
    enabled: true,
  },
  includeStressInStats: true,
  macro: {
    usdCagrPct: 6,
    cnyCagrPct: 6,
    eurCagrPct: 6,
    goldUsdCagrPct: 12,
    fxSpotUsdRub: 95,
    fxSpotCnyRub: 13,
    fxSpotEurRub: 102,
  },
  forecastBranch: {
    enabled: false,
    spreadPp: 0,
    points: DEFAULT_KEY_RATE_POINTS,
  },
};

const OFZ_26243: Iis3InstrumentInput = {
  id: "SU26243RMFS4", name: "ОФЗ 26243", kind: "rub_bond", currency: "RUB",
  faceValue: 1000, pricePercent: 65.287, accruedIntRub: 4.3,
  couponPercent: 9.8, couponPeriodDays: 182, matDate: "2038-05-19",
  offerDate: null, currentYtmPercent: 17.48, coupons: [],
};

const OFZ_26218: Iis3InstrumentInput = {
  id: "SU26218RMFS6", name: "ОФЗ 26218", kind: "rub_bond", currency: "RUB",
  faceValue: 1000, pricePercent: 76.268, accruedIntRub: 20.03,
  couponPercent: 8.5, couponPeriodDays: 182, matDate: "2031-09-17",
  offerDate: null, currentYtmPercent: 16.38, coupons: [],
};

const OFZ_26242: Iis3InstrumentInput = {
  id: "SU26242RMFS6", name: "ОФЗ 26242", kind: "rub_bond", currency: "RUB",
  faceValue: 1000, pricePercent: 87.452, accruedIntRub: 26.39,
  couponPercent: 9, couponPeriodDays: 182, matDate: "2029-08-29",
  offerDate: null, currentYtmPercent: 15.34, coupons: [],
};

/** Стартовые составы на 20 млн ₽ (база 16–17.12.2026, MOEX ISS MARKETPRICE). */
export const DEFAULT_IIS3_PORTFOLIOS: Iis3Portfolio[] = [
  {
    id: "p_10_10",
    name: "10/10 · ОФЗ 26243 + 26218",
    legs: [
      { ...OFZ_26243, amountRub: 10_000_000 },
      { ...OFZ_26218, amountRub: 10_000_000 },
    ],
  },
  {
    id: "p_17_3",
    name: "17/3 · ОФЗ 26243 + 26242",
    legs: [
      { ...OFZ_26243, amountRub: 17_000_000 },
      { ...OFZ_26242, amountRub: 3_000_000 },
    ],
  },
];
