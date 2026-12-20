/**
 * @fileoverview Pure TypeScript contracts for the step-by-step Sandbox Operations Report
 * (IIS-3 and BS): initial allocation, operation ledger, reinvest trace, monthly timeline,
 * and 1:1 reconciliation with SandboxSimResult.
 */

import type { Iis3TermStatus } from "./advisor-types";
import type {
  SandboxAccount,
  SandboxEntryMode,
  SandboxInstrumentKind,
  SandboxMacroSummary,
  SandboxReinvestMode,
  SandboxTaxScaleMode,
} from "./sandbox-types";

export type SandboxOperationKind =
  | "deposit"
  | "buy"
  | "buffer_park"
  | "buffer_release"
  | "coupon"
  | "dividend"
  | "amortization"
  | "redemption"
  | "reinvest"
  | "tax_annual"
  | "sell_exit"
  | "tax_terminal"
  | "withdraw";

export type SandboxReportScope = "all" | "iis3" | "bs";

export interface SandboxReinvestTraceItem {
  rowIndex: number;
  secid: string;
  account: SandboxAccount;
  sourceDate: string;
  yearIndex: number;
  tYears: number;
  sourceKind: "coupon" | "dividend" | "principal";
  grossAmountRub: number;
  taxWithheldRub: number;
  netReinvestedRub: number;
  rateAnnualFraction: number;
  rateMode: SandboxReinvestMode;
  horizonDeltaYears: number;
  growthToEndRub: number;
  endValueRub: number;
}

export interface SandboxInitialAllocationRow {
  secid: string;
  shortName: string;
  kind: SandboxInstrumentKind;
  account: SandboxAccount;
  targetWeightPercent: number;
  actualWeightPercent: number;
  targetRub: number;
  initialLots: number;
  initialQuantity: number;
  dirtyPriceRub: number;
  dirtyLotCostRub: number;
  investedAtStartRub: number;
  parkedInBufferRub: number;
  uninvestedCashRub: number;
  isStaged: boolean;
  noteRu: string;
}

export interface SandboxOperationRow {
  seq: number;
  date: string;
  monthIndex: number;
  yearIndex: number;
  account: SandboxAccount | "portfolio";
  secid: string | null;
  shortName: string | null;
  kind: SandboxOperationKind;
  labelRu: string;
  amountRub: number;
  quantity: number | null;
  priceRub: number | null;
  ratePercent: number | null;
  taxRub: number;
  reinvestGainRub: number;
  detailsRu: string;
}

export interface SandboxMonthlySnapshotRow {
  monthIndex: number;
  date: string;
  keyRatePercent: number;
  bufferBalanceRub: number;
  securitiesValueRub: number;
  reinvestPoolRub: number;
  cashBalanceRub: number;
  portfolioValueRub: number;
  monthCouponsRub: number;
  monthDividendsRub: number;
  monthPrincipalRub: number;
  monthTaxRub: number;
  trancheEntriesCount: number;
  eventsSummaryRu: string;
}

export interface SandboxReportReconciliation {
  capitalRub: number;
  investedExactRub: number;
  uninvestedCashExactRub: number;
  couponsAndDivsExactRub: number;
  terminalProceedsExactRub: number;
  reinvestGainExactRub: number;
  grossFinalExactRub: number;
  totalTaxExactRub: number;
  netFinalExactRub: number;
  simGrossFinalRub: number;
  simTotalTaxRub: number;
  simNetFinalRub: number;
  diffGrossRub: number;
  diffTaxRub: number;
  diffNetRub: number;
  roundingDiffRub: number;
  isExactMatch: boolean;
}

export interface SandboxOperationsReport {
  asOfDate: string;
  endDate: string;
  horizonYears: number;
  capitalRub: number;
  reinvestMode: SandboxReinvestMode;
  taxScaleMode: SandboxTaxScaleMode;
  entryMode: SandboxEntryMode;
  iisTermStatus: Iis3TermStatus;
  macroSummary: SandboxMacroSummary;
  initialAllocations: SandboxInitialAllocationRow[];
  operations: SandboxOperationRow[];
  reinvestTrace: SandboxReinvestTraceItem[];
  monthlyTimeline: SandboxMonthlySnapshotRow[];
  reconciliation: SandboxReportReconciliation;
  warningsRu: string[];
  notesRu: string[];
}

export interface SandboxReportOperationFilters {
  scope: SandboxReportScope;
  secid: string | null;
  kinds: SandboxOperationKind[] | null;
}
