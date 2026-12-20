/**
 * @fileoverview Pure data contracts for the Model Portfolio Sandbox ("Песочница").
 * Zero runtime dependencies; shared by client, server and Vitest suite.
 */

import type { AssetClassId, Iis3TermStatus } from "./advisor-types";
import type { FloaterBenchmark } from "./floater-benchmark";
import type { KeyRateForecastPoint } from "./key-rate-curve";

export type { KeyRatePresetId } from "./key-rate-curve";

export type SandboxInstrumentKind =
  | "ofz"
  | "corp_bond"
  | "replacement_bond"
  | "fund_mm"
  | "fund_gold"
  | "fund_other"
  | "spot_gold"
  | "equity";

export type SandboxAccount = "iis3" | "bs";
export type MacroPresetId = "hist_10y" | "hist_15y" | "hist_20y" | "ppp_parity" | "custom";
export type SandboxReinvestMode = "fdm_curve" | "target_roll" | "none";
export type SandboxTaxScaleMode = "2026_13_15" | "2027_363fz";
export type SandboxEntryMode =
  | "lump_sum"
  | "auto_adaptive"
  | "auto_balanced"
  | "auto_peak"
  | "split_50_50"
  | "dca_4q";

export interface SandboxEntryTranche {
  offsetMonths: number;
  share: number;
}

export interface SandboxEntryScheduleItem {
  secid: string;
  shortName: string;
  account: SandboxAccount;
  trancheIndex: number;
  offsetMonths: number;
  entryDate: string;
  sharePercent: number;
  allocatedAtStartRub: number;
  bufferGrossRub: number;
  entryYtmPercent: number | null;
  dirtyPriceRub: number;
  lots: number;
  quantity: number;
  executed: boolean;
}

export interface SandboxEntryPlanSummary {
  mode: SandboxEntryMode;
  peakMonths: number;
  deltaPeakPp: number;
  stagedSecids: string[];
  parkedAtStartRub: number;
  schedule: SandboxEntryScheduleItem[];
  reasonRu?: string;
  adaptiveAdvantagePercent?: number;
}

export interface SandboxMacroConfig {
  preset: MacroPresetId;
  /** Used only when preset === "custom"; otherwise preset table values apply. */
  customFxCagrPercent?: number;
  customXauUsdCagrPercent?: number;
  spotUsdRub: number;
  spotGoldRubPerGram: number;
  spotKeyRatePercent: number;
  terminalKeyRatePercent: number;
  rateHalfLifeYears: number;
  /** Опциональная 3-точечная траектория КС; при наличии заменяет exp-кривую. */
  keyRatePoints?: readonly KeyRateForecastPoint[];
  inflationRubPercent: number;
}

export interface SandboxMacroSummary {
  preset: MacroPresetId;
  labelRu: string;
  fxCagrPercent: number;
  xauUsdCagrPercent: number;
  goldRubCagrPercent: number;
  endUsdRub: number;
  endGoldRubPerGram: number;
  spotXauUsdPerOz: number;
  endXauUsdPerOz: number;
  keyRateAveragePercent: number;
  keyRateEndPercent: number;
  keyRateTerminalPercent: number;
}

export interface SandboxDatedFlowNative {
  /** YYYY-MM-DD */
  date: string;
  /** Amount per 1 security in nominal currency. */
  value: number;
}

export interface SandboxSecuritySpec {
  secid: string;
  isin: string | null;
  shortName: string;
  kind: SandboxInstrumentKind;
  assetClass: AssetClassId;
  boardId: string;
  lotSize: number;
  currency: "RUB" | "USD" | "EUR" | "CNY" | "GLD";
  /** Spot FX rate to RUB on asOfDate (1 for RUB). */
  fxToRub: number;
  cleanPriceRub: number;
  accruedIntRub: number;
  dirtyLotCostRub: number;
  faceValueNative: number;
  matDate: string | null;
  offerDate: string | null;
  ytmPercent: number | null;
  couponsNative: SandboxDatedFlowNative[];
  amortizationsNative: SandboxDatedFlowNative[];
  /** Модель купона; отсутствие = фиксированный купон по `couponsNative`.
   * "floating_unsupported" — флоатер, не моделируемый в v1 (корпоративный выпуск, старые ОФЗ-ПК). */
  couponModel?: "fixed" | "floating" | "floating_unsupported";
  couponPeriodDays?: number | null;
  nextCouponDate?: string | null;
  /** Даты всех купонов ISS (включая неизвестные суммы) — календарь флоатера по фактам. */
  couponDates?: string[];
  /** Бенчмарк флоатера из ISS description (KEY_RATE = КС ЦБ, RUONIA). */
  floaterBenchmark?: FloaterBenchmark | null;
  /** ISS COUPON_BENCHMARK_SPREAD, п.п. (null — старый снимок / не флоатер). */
  floaterSpreadPp?: number | null;
  terPercent: number;
  dividendYieldPercent: number;
  expectedTotalReturnPercent: number | null;
  ldvEligible: boolean;
  spotGoldArt217Exempt: boolean;
  iis3BrokerWarningRu: string | null;
}

export interface SandboxDraftRow {
  secid: string;
  weightPercent: number;
  account: SandboxAccount;
}

export interface SandboxSimInput {
  asOfDate: string;
  horizonYears: number;
  capitalRub: number;
  iisOpenYear: number;
  reinvestMode: SandboxReinvestMode;
  taxScaleMode: SandboxTaxScaleMode;
  entryMode?: SandboxEntryMode;
  macro: SandboxMacroConfig;
  rows: SandboxDraftRow[];
  specs: Record<string, SandboxSecuritySpec>;
}

export interface SandboxRowResult {
  secid: string;
  shortName: string;
  kind: SandboxInstrumentKind;
  account: SandboxAccount;
  targetWeightPercent: number;
  actualWeightPercent: number;
  lots: number;
  quantity: number;
  initialLots?: number;
  initialQuantity?: number;
  dirtyLotCostRub: number;
  investedRub: number;
  uninvestedCashRub: number;
  couponsAndDivsGrossRub: number;
  terminalProceedsGrossRub: number;
  reinvestGainGrossRub: number;
  grossTotalEndRub: number;
  grossProfitRub: number;
}

export interface SandboxYearLedgerRow {
  yearIndex: number;
  couponsBsRub: number;
  couponsIisRub: number;
  dividendsBsRub: number;
  dividendsIisRub: number;
  redemptionsAndSalesGainBsRub: number;
  ldvDeductionUsedRub: number;
  art217ExemptGainRub: number;
  iisExemptGainRub: number;
  taxableBaseRub: number;
  taxPaidRub: number;
  reinvestBalanceEndRub: number;
}

export interface SandboxCheckpoint {
  years: number;
  netFinalRub: number;
  nominalCagrNetPercent: number;
  iisExempt: boolean;
}

export interface SandboxSimResult {
  asOfDate: string;
  endDate: string;
  horizonYears: number;
  capitalRub: number;
  totalWeightPercent: number;
  investedRub: number;
  uninvestedCashRub: number;
  grossFinalRub: number;
  totalTaxRub: number;
  taxSavedByExemptionsRub: number;
  netFinalRub: number;
  netProfitRub: number;
  xirrNetPercent: number | null;
  nominalCagrNetPercent: number;
  realCagrNetPercent: number;
  macroSummary: SandboxMacroSummary;
  iisTermStatus: Iis3TermStatus;
  rows: SandboxRowResult[];
  yearlyLedger: SandboxYearLedgerRow[];
  warningsRu: string[];
  entryPlan?: SandboxEntryPlanSummary;
  checkpoints?: {
    point3y: SandboxCheckpoint;
    pointHorizon: SandboxCheckpoint;
    point5y: SandboxCheckpoint;
  };
}

export interface SandboxSearchItem {
  secid: string;
  shortName: string;
  boardId: string | null;
  groupRu: string;
}

export interface SandboxResolveResponse {
  asOfDate: string;
  spotUsdRub: number;
  spotGoldRubPerGram: number;
  keyRatePercent: number;
  specs: Record<string, SandboxSecuritySpec>;
  missingSecids: string[];
  stale: boolean;
}
