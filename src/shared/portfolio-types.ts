/**
 * @fileoverview Canonical portfolio engine contracts (Iteration 1).
 * Non-negative loss convention: every risk threshold and loss is a fraction 0..1.
 */

import type { AssetClassId } from "./advisor-types";

/** Portfolio weights as fractions (Σ = 1), not percentages. */
export type Weights = Record<AssetClassId, number>;

/** Non-negative loss magnitude (0.125 = 12.5 %). */
export type LossMagnitude = number;

export type PreserveMode = "real" | "nominal" | "target";

export type GateStatus = "PASS" | "FAIL" | "UNVERIFIED";

export type Feasibility =
  | "ACHIEVABLE_RISK_FREE"
  | "REQUIRES_RISK_BUDGET"
  | "INFEASIBLE";

export interface RiskProfileInput {
  capitalRub: number;
  externalCushionRub: number;
  horizonYears: number;
  annualNetWithdrawalRub: number;
  preserveMode: PreserveMode;
  /** Expected inflation as a fraction (0.06 = 6 %). */
  expectedInflation: number;
  /** Effective tax rate 0..0.22. */
  effectiveTaxRate: number;
  /** TER + fees + spread, fraction ≥ 0. */
  feeDrag: number;
  /** Owner drawdown tolerance, fraction > 0. */
  dTolerance: number;
  /** Buffer before stop, fraction > 0 (default 0.02). */
  dBuffer: number;
  targetTerminalCapitalRub?: number;
  /** TD-41: сумма на ИИС-3, ₽ (0 = весь капитал на БС). Опционально для старых политик. */
  iisRub?: number;
  /** TD-41: год открытия ИИС-3; с iisRub > 0 включает проверку срока через calcAdvisorTax. */
  iisOpenYear?: number;
  /** TD-41: максимальная ключевая ставка года, % — льгота вкладов 1 млн × maxKeyRate. */
  maxKeyRatePercent?: number;
  asOfDate: string;
  maxDurationYears: number;
  maxFxShare: number;
  maxSingleFactorCvarShare: number;
  maxEquityCvarShare: number;
}

export interface RequiredReturnResult {
  withdrawalRate: number;
  rReqNetNom: number;
  rReqGross: number;
}

export interface AlmContours {
  contourARub: number;
  contourBRub: number;
  contourAShare: number;
  monthsCovered: number;
  /** 12-month liquidity need net of the external cushion (rubles). */
  horizon12mRub: number;
}

export interface RiskProfileDerived extends RequiredReturnResult {
  dCapacity: number;
  dStop: number;
  dTest: number;
  feasibility: Feasibility;
  alm: AlmContours;
  /** Liquidity floor for Min-CVaR: min(0.65, horizon12mRub / capital). */
  almLiquidityFloor: number;
}

export type StressCovarianceMode = "empirical" | "parametric_fallback";

export interface ShrinkageResult {
  sample: number[][];
  ledoitWolf: number[][];
  shrinkageDelta: number;
}

export interface StressCovarianceConfig {
  /** Explicit lift for the fallback correlation, 0..1. */
  parametricLift: number;
  /** Explicit multiplier for fallback risk-asset volatilities, ≥ 1. */
  parametricVolMultiplier: number;
}

export interface StressCovarianceResult {
  stress: number[][];
  mode: StressCovarianceMode;
  crisisDays: number;
}

export interface CovarianceResult {
  sample: number[][];
  ledoitWolf: number[][];
  stress: number[][];
  shrinkageDelta: number;
  stressMode: StressCovarianceMode;
  crisisDays: number;
}

export interface RiskContributionReport {
  volAnnual: number;
  cvar95: number;
  rcVol: Weights;
  rcCvar: Weights;
  portfolioDuration: number;
  maxFactorCvarShare: number;
  equityCvarShare: number;
}

export interface ReverseStressResult {
  shockVector: Weights;
  mahalanobisDistance: number;
  passesDistanceGate: boolean;
}

export type GateId = "G1" | "G2" | "G3" | "G4" | "G5" | "G6" | "G7" | "G8";

export interface GateEvaluation {
  id: GateId;
  titleRu: string;
  status: GateStatus;
  actualRu: string;
  thresholdRu: string;
  detailRu: string;
}

export interface CanonicalStressReport {
  gates: GateEvaluation[];
  overallStatus: GateStatus;
  disclaimerRu: string;
  historicalWorstMdd: number;
  bootstrapProbExceedStop: number;
  bootstrapCvar95Mdd: number;
  syntheticWorstLoss: number;
  reverseStress: ReverseStressResult;
  riskBudget: RiskContributionReport;
  validationWindowMode: "split_holdout" | "in_sample";
  optimizationWindowLabelRu: string;
  validationWindowLabelRu: string;
  statusAxes: { model: GateStatus; data: GateStatus; execution: GateStatus };
}

export interface OptimizerResult {
  method: "ERC" | "HRP" | "CVAR";
  weights: Weights;
  bandLow: Weights;
  bandHigh: Weights;
  expectedNetReturn: number;
  worstStressLoss: number;
  /** Backward-compatible alias of solverFeasible. */
  feasible: boolean;
  solverFeasible: boolean;
  allGatesPassed: boolean;
  roleNoteRu: string;
  violations: string[];
  /** Доля классов, прижатых к l_i/u_i (§7.4) — 0..1. */
  pinnedShare: number;
  /** `pinnedShare > 0.5`: точка весов — угловое решение. */
  cornered: boolean;
  /** LP cutting-plane certificate gap (CVAR only). */
  lpGap?: number;
  /** Actual Min-CVaR return target used after profile binding (CVAR only). */
  targetReturnUsed?: number;
}
