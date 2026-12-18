/**
 * @fileoverview Shared BPIF monitoring types (contract between server enrichment
 * and the funds monitor UI, spec-bpif-monitoring §2.1).
 */

export type BpifCategory = "money_market" | "bonds" | "equities" | "gold" | "fx" | "mixed";
export type BpifBenchmarkId = "RUSFARIND" | "MCFTR" | "RGBITR" | "RUCBITR1Y" | "GLDRUB_TOM";
export type BpifAnomalyKind = "premium_high" | "discount_deep" | "spread_wide" | "lag_high";

export interface BpifAnomaly {
  kind: BpifAnomalyKind;
  severity: "info" | "warn" | "danger";
  label: string;
  detail: string;
}

export interface BpifRowMetrics {
  category: BpifCategory;
  benchmarkId: BpifBenchmarkId | null;
  inavId: string | null;
  inavRub: number | null;
  inavCurrency: string | null;
  inavFxConverted: boolean;
  /** Премия (>0) или дисконт (<0) живой цены LAST к iNAV, %. */
  premiumPct: number | null;
  /** Спред стакана в % от цены (из BID/OFFER). */
  spreadPct: number | null;
  /** Доходность EOD-к-EOD за 1М / 3М / 1Г, %. */
  return1mPct: number | null;
  return3mPct: number | null;
  return1yPct: number | null;
  /** Аннуализированная доходность за 3М для ФДМ (null для прочих категорий). */
  annualized3mPct: number | null;
  /** Отставание/опережение фонда к бенчмарку за 1Г (fund1y - bench1y), п.п. */
  trackingDiff1yPp: number | null;
  anomalies: BpifAnomaly[];
}

export interface BpifBenchmarkSummary {
  id: BpifBenchmarkId;
  label: string;
  return1mPct: number | null;
  return3mPct: number | null;
  return1yPct: number | null;
  asOfDate: string | null;
}

export interface InavQuote {
  value: number;
  currencyId: string;
}

export interface BpifInavMatch {
  inavId: string;
  inavRub: number;
  inavCurrency: string;
  fxConverted: boolean;
}

export interface BpifAnomalyInput {
  category: BpifCategory;
  premiumPct: number | null;
  spreadPct: number | null;
  trackingDiff1yPp: number | null;
}
