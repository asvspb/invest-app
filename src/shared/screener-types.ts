/**
 * @fileoverview Shared types for the two-stage instrument screener & reliability rating.
 * Stage 1 covers ofz, funds, replacement, gold (Stage 2 extends with equities, indices, corp_bonds).
 */

import type { BpifBenchmarkSummary, BpifRowMetrics } from "./screener-bpif";
import type { BondCreditStress } from "./credit-stress";
import type { ValuationCompactSummary } from "./equity-risk-premium";

export type ScreenerGroup =
  | "ofz"
  | "corp_bonds"
  | "replacement"
  | "funds"
  | "gold"
  | "equities"
  | "indices";

export type ScreenerGrade = "A" | "B" | "C" | "REJECT";
export type ProvenanceTag = "fact_iss" | "fact_cbr" | "passport" | "model";
export type ScreenerCurrency = "RUB" | "USD" | "EUR" | "CNY";
export type IssuerTier = "AAA" | "AA";

export interface ScoreBreakdownItem {
  key: string;
  labelRu: string;
  points: number;
  maxPoints: number;
  actualRu: string;
  provenance: ProvenanceTag;
}

export interface ScreenerItem {
  secid: string;
  isin: string | null;
  shortName: string;
  group: ScreenerGroup;
  subCategoryRu: string;
  grade: ScreenerGrade;
  score: number;
  passedGates: boolean;
  rejectReasonsRu: string[];
  /** Bonds: YTM %, funds/gold: TER % (or null if N/A). */
  yieldOrTerPercent: number | null;
  durationYears: number | null;
  maturityDate: string | null;
  lotCostRub: number | null;
  dailyVolumeRub: number | null;
  /** Bid-ask spread in bps, or null when orderbook is closed/unavailable. */
  spreadBps: number | null;
  currency: ScreenerCurrency;
  iis3Eligible: boolean;
  ldvEligible: boolean;
  breakdown: ScoreBreakdownItem[];
  /** Купонные показатели бондов (null/undefined для фондов/золота/акций). */
  couponValueRub?: number | null;
  couponPerYear?: number | null;
  couponRatePercent?: number | null;
  /** Дата следующего купона, НКД в ₽, цена % и номинал (для расчёта нетто-доходности в таблице). */
  pricePercent?: number | null;
  faceValue?: number | null;
  nextCouponDate?: string | null;
  nkdRub?: number | null;
  /** Stage 2 equity/index metrics (null/undefined for fixed-income/funds). */
  rs6mPercent?: number | null;
  maxDrawdown1yPercent?: number | null;
  dividendYearsHit?: number | null;
  sma200Ratio?: number | null;
  regimeVerdictRu?: string | null;
  /** Цена бумаги (₽) для таблицы мониторинга БПИФ. */
  priceRub?: number | null;
  /** Полное название из ISS SECNAME (для классификации БПИФ и тултипа). */
  secName?: string | null;
  /** Метрики мониторинга БПИФ (только group === "funds"). */
  bpif?: BpifRowMetrics;
  /** Кредитный стресс облигации (corp_bonds — полная оценка; ofz/replacement — неприменимость). */
  creditStress?: BondCreditStress;
}

export interface ScreenerCounts {
  total: number;
  gradeA: number;
  gradeB: number;
  gradeC: number;
  rejected: number;
}

export interface ScreenerResponse {
  group: ScreenerGroup;
  asOf: string;
  stale: boolean;
  keyRatePercent: number;
  horizonYears: number;
  counts: ScreenerCounts;
  items: ScreenerItem[];
  rotationSignals?: RotationSignalsResult;
  bpifBenchmarks?: BpifBenchmarkSummary[];
  /** Справочный контекст оценки (ERP / реальная ставка ОФЗ-ИН), только для indices. */
  valuationContext?: ValuationCompactSummary | null;
}

export interface RawBondCandidate {
  secid: string;
  isin: string | null;
  shortName: string;
  boardId: string;
  bondType: string | null;
  faceUnit: string;
  faceValue: number;
  pricePercent: number;
  lotSize: number;
  listLevel: number;
  matDate: string | null;
  offerDate: string | null;
  /** Колл-оферта эмитента (REJECT в HtM). Отдельно от offerDate (активный режим). */
  callOfferDate?: string | null;
  /** Пут-оферта владельца (допустима в HtM, эффективное погашение). */
  putOfferDate?: string | null;
  /** Дата последней сделки (свежесть котировки в HtM). */
  lastTradeDate?: string | null;
  /** Купон: размер выплаты ₽ и период в днях (таблица рейтинга бондов). */
  couponValueRub?: number | null;
  couponPeriodDays?: number | null;
  /** Фиксированная купонная ставка, % годовых (ISS COUPONPERCENT или расчёт). */
  couponRatePercent?: number | null;
  nextCouponDate?: string | null;
  nkdRub?: number | null;
  yieldPercent: number;
  durationYears: number | null;
  dailyVolumeRub: number;
  bid: number | null;
  ask: number | null;
  marketClosed?: boolean;
}

export interface RawFundCandidate {
  secid: string;
  isin: string | null;
  shortName: string;
  priceRub: number;
  lotSize: number;
  dailyVolumeRub: number;
  bid: number | null;
  ask: number | null;
  marketClosed?: boolean;
  /** Closing price of the previous session (EOD basis for BPIF returns). */
  prevPriceRub?: number | null;
  /** ISS SECNAME — полное название фонда (TQBR SHORTNAME = "XXXX ETF"). */
  secName?: string | null;
}

export interface RawGoldSpot {
  secid: string;
  shortName: string;
  priceRubPerGram: number;
  lotSize: number;
  dailyVolumeRub: number;
  bid: number | null;
  ask: number | null;
  marketClosed?: boolean;
}

/** Стратегия отбора: «Активная» (дефолт) или «Держу до погашения (HtM)». */
export type ScreenerStrategyMode = "active" | "htm";

export interface ScreenerEvalContext {
  asOfDate: string;
  keyRatePercent: number;
  horizonYears: number;
  fxRates?: Record<string, number>;
  strategyMode?: ScreenerStrategyMode;
}

export interface EquitySeriesPoint {
  date: string;
  close: number;
  valueRub?: number;
}

export interface EquityDividendItem {
  registryCloseDate: string;
  value: number;
  currencyId?: string;
}

export interface RawEquityCandidate {
  secid: string;
  isin: string | null;
  shortName: string;
  priceRub: number;
  lotSize: number;
  listLevel: number;
  dailyVolumeRub: number;
  bid: number | null;
  ask: number | null;
  history: EquitySeriesPoint[];
  dividends: EquityDividendItem[];
  adv60dRub?: number | null;
}

export interface RawIndexInput {
  secid: string;
  nameRu: string;
  kind: "macro" | "sector" | "benchmark";
  series: EquitySeriesPoint[];
}

export type RotationSignalStatus = "red" | "yellow" | "green" | "unknown";
export type RotationVerdict = "HOLD_CASH" | "ROTATE_TO_BONDS" | "ROTATE_TO_EQUITIES";
export type RotationIndicatorId = "key_rate" | "yield_curve" | "equity_trend" | "equity_vs_cash";

export interface RotationIndicator {
  id: RotationIndicatorId;
  labelRu: string;
  status: RotationSignalStatus;
  value: number | null;
  actualRu: string;
  ruleRu: string;
}

export interface RotationSignalsResult {
  verdict: RotationVerdict;
  verdictLabelRu: string;
  fdmTargetRangeRu: string;
  equityTargetRangeRu: string;
  summaryRu: string;
  dCapReminderRu: string | null;
  rusfarFallbackUsed: boolean;
  ofzSampleCount: number;
  indicators: RotationIndicator[];
}
