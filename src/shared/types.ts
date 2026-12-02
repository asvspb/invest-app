/**
 * @fileoverview Shared domain types for invest-app calculators.
 * Pure data contracts — no runtime, no DOM. Used by tax/asset/retail modules.
 */

/** Result of progressive NDFL calculation (ст. 214.2 НК РФ). */
export interface TaxResult {
  yearlyLimit: number;
  taxableIncome: number;
  taxAmount: number;
  taxFreeUsed: number;
}

/** Property tax result (ст. 217 п.17.1 + ст. 220 НК РФ) for OMS/currency sale. */
export interface PropertyTaxResult {
  /** true if holdPeriod ≥ 3 years (≈1095 days) — income fully exempt. */
  isExempt: boolean;
  /** Holding period in whole+fractional years (holdPeriod / 365). */
  holdingYears: number;
  /** 250 000₽ deduction applied when no purchase docs (0 otherwise). */
  deductionApplied: number;
  /** Taxable property income (≥ 0), after expenses or deduction. */
  taxableIncome: number;
  /** NDFL: 13% up to 2.4M, 15% above (0 if exempt or no base). */
  taxAmount: number;
}

/** Input params for the shared buy-low/sell-high core (currency & metals). */
export interface AssetRoundTripParams {
  /** Initial amount in rubles. */
  amount: number;
  /** Price at which the asset is bought (₽ per unit). */
  buyPrice: number;
  /** Price at which the asset is sold (₽ per unit). */
  sellPrice: number;
  /** Reference CBR price for spread calculation (0 = unknown, spreads → 0). */
  refPrice: number;
  /** Holding period in days (for annualized yield + 3-year exemption). */
  holdPeriod: number;
  /** Purchase documents available? true → expenses used; false → 250 000₽ deduction. */
  hasPurchaseDocs: boolean;
}

/** Result of the shared buy-low/sell-high core. */
export interface AssetRoundTripResult {
  /** Units of asset bought (amount / buyPrice). */
  units: number;
  /** Rubles received after selling all units. */
  rubAfterSell: number;
  /** Net profit (rubAfterSell - amount), may be negative. */
  profit: number;
  /** Period yield (%): profit / amount × 100. */
  periodYield: number;
  /** Annualized yield (%): periodYield × 365 / holdPeriod. */
  yearlyYield: number;
  /** Buy-side spread: buyPrice - refPrice (positive = overpaid). */
  spreadBuy: number;
  /** Sell-side spread: refPrice - sellPrice (positive = underpaid). */
  spreadSell: number;
  /** totalSpread = spreadBuy + spreadSell. */
  totalSpread: number;
  /** Buy-side margin (%). */
  marginBuy: number;
  /** Sell-side margin (%). */
  marginSell: number;
  /** totalMargin (%). */
  marginTotal: number;
  /** Property NDFL result (ст. 217/220) — OMS & currency are property, not deposits. */
  tax: PropertyTaxResult;
  /** Final rubles after tax: rubAfterSell - tax.taxAmount. */
  finalAmount: number;
}

/** Retail business metrics (revenue/cost/expenses model). */
export interface RetailMetrics {
  /** profit = revenue - cost - expenses. */
  profit: number;
  /** markup (%) = profit / cost × 100 (0 if cost = 0). */
  markup: number;
  /** margin (%) = profit / revenue × 100 (0 if revenue = 0). */
  margin: number;
  /** ROI (%) = profit / (cost + expenses) × 100 (0 if invested = 0). */
  roi: number;
  /** Annualized yield (%) = ROI × 12 / period. */
  yearlyYield: number;
}

/** Retail tax regime (НПД / УСН доходы / УСН доходы−расходы / ОСНО). */
export type RetailTaxRegime = "npd" | "usn-income" | "usn-dr" | "osno";

/** Result of the retail tax calculation (one of NPD / USN / ОСНО regimes). */
export interface RetailTaxResult {
  /** Selected regime (RetailTaxRegime value). */
  regime: string;
  /** Tax base of the regime (revenue for НПД/УСН-доходы, profit for УСН-ДР/ОСНО). */
  taxableIncome: number;
  /** Tax payable for the regime. */
  taxAmount: number;
  /** Effective rate vs revenue (%): tax / revenue × 100 (0 if revenue = 0). */
  effectiveRatePct: number;
  /** Human-readable explanation for the UI. */
  note: string;
}

// --- CBR API response contracts (server → client) ---

export interface CbrRateResponse {
  rate: number;
  cached?: boolean;
  stale?: boolean;
}

export interface CbrRatesResponse {
  date: string;
  rates: Record<string, number>;
  cached?: boolean;
  stale?: boolean;
}

export interface CbrMetalPrice {
  Au: number;
  Ag: number;
  Pt: number;
  Pd: number;
}

export interface CbrMetalsResponse {
  date: string;
  metals: CbrMetalPrice;
  cached?: boolean;
  stale?: boolean;
}

/** MOEX ISS exchange rate for the bank-vs-exchange comparison. */
export interface MoexRateResponse {
  code: string;
  price: number;
  date: string; // Moscow date, YYYY-MM-DD
  time: string; // HH:MM:SS from the exchange; "" when price came from MARKETPRICE
  cached?: boolean;
  stale?: boolean;
}

/** Inputs for compareFxChannels (docs/ai/spec-fx-bank-vs-exchange.md §2). */
export interface FxChannelParams {
  amount: number; // ₽
  marketPrice: number; // ₽/unit, exchange quote
  bankSpreadPercent: number; // full bank spread, %
  brokerFeePercent: number; // broker + exchange fee, %
}

export interface FxChannelResult {
  channel: "bank" | "exchange";
  buyPrice: number;
  sellPrice: number;
  units: number;
  proceeds: number;
  net: number; // proceeds - amount
  costPercent: number; // |net| / amount * 100
  breakEvenPrice: number; // sell price where net = 0
  breakEvenGrowthPercent: number; // breakEvenPrice / marketPrice - 1
}

export interface FxChannelsResult {
  bank: FxChannelResult;
  exchange: FxChannelResult;
  better: "bank" | "exchange" | "equal";
  savingsRub: number; // how much better the chosen channel is
}

/** Metrics allowed in the forecast book (spec-forecast-book §1, §5a). */
export const FORECAST_METRICS = [
  "key_rate",
  "usd_rub",
  "eur_rub",
  "gold",
  "dep_top_1y",
  "imoex",
  "rtsi",
  "rgbi",
  "usd_moex",
  "mcftr",
  "rgbitr_1y",
  "rgbitr_3y",
  "rgbitr_5y",
  "rgbitr_5p",
  "rgbitr_10y",
  "gold_rub",
  "usd_share_reserves",
  "us_debt",
  "event",
] as const;

export type ForecastMetric = (typeof FORECAST_METRICS)[number];

export interface Forecast {
  id: number;
  metric: string;
  source: string;
  author: string | null;
  target_date: string;
  predicted_value: number;
  direction: "up" | "down" | "flat" | null;
  probability: number | null;
  made_at: string;
  horizon_days: number;
  notes: string | null;
}

export interface Observation {
  id: number;
  metric: string;
  as_of_date: string;
  value: number;
  source: string;
}

export interface ForecastScore {
  forecastId: number;
  metric: string;
  targetDate: string;
  predictedValue: number;
  actualValue: number | null;
  absError: number | null;
  pctError: number | null;
  directionHit: boolean | null;
  brier: number | null;
}

/** GET /api/fc/score row: forecast + computed score (event rows carry a note). */
export interface ScoredForecast {
  forecast: Forecast;
  score: ForecastScore;
  note?: string;
}

export interface SectorSeriesPoint {
  date: string;
  value: number;
}

export interface SectorRow {
  id: number;
  sector: string;
  week: string;
  index_value: number;
  imoex_value: number;
  rs_6m: number | null;
  margin_trend: "up" | "down" | "flat" | null;
  margin_streak: number | null;
  regulatory_flag: number;
  regulatory_note: string | null;
  /** id последнего события сектора (только в ответе traffic-light). */
  event_id?: number | null;
}

export type TrafficLight = "red" | "yellow" | "green";

/** Одна строка ответа GET /api/sector/traffic-light. */
export interface SectorSnapshot {
  sector: string;
  ticker: string;
  inPortfolio: boolean;
  row: SectorRow;
  signal: SectorSignal;
}

export interface SectorSignal {
  color: TrafficLight;
  provisional: boolean;
  reasons: string[];
  reminder: string;
}

// --- MOEX ISS bond contracts (definitions live with the parser; re-exported here) ---
export type {
  BondSearchItem,
  BondCouponItem,
  BondIssDetails,
  BondSearchResponse,
  BondDetailsResponse,
} from "./bond-moex";

export type {
  BondBoardCandidate,
  BondBoardResponse,
  LadderRiskFilter,
} from "./bond-board";
