/**
 * @fileoverview Типы «Тестера стратегий» Pro 5-Axis (Этап 3): конфиг, сделки,
 * кривая капитала, метрики. Чистые типы без логики.
 */

export type EntrySystem = "combined" | "breakout" | "pullback";
export type ExitSystem = "supertrend" | "donchian20" | "both";
export type ChartTf = "D" | "W" | "M" | "Y";

export interface BacktestConfig {
  entrySystem: EntrySystem;
  exitSystem: ExitSystem;
  allowShort: boolean;
  /** Volatility Position Sizing (риск % капитала до стопа Supertrend, без плеча). */
  useVolSizing: boolean;
  riskPct: number;
  initialCapital: number;
  commissionPct: number;
  slippageBps: number;
  useSma200Filter: boolean;
  useObvFilter: boolean;
  useRvolFilter: boolean;
  useAntiChase: boolean;
  useFlatFilter: boolean;
  useRsFilter: boolean;
  /** Детектор выдыхания: подтяжка выхода до Donchian 20 при затухании объёма в прибыли. */
  useExhaustionGuard: boolean;
  startDate: string | null;
  endDate: string | null;
}

export const DEFAULT_BACKTEST_CONFIG: BacktestConfig = {
  entrySystem: "combined",
  exitSystem: "supertrend",
  allowShort: false,
  useVolSizing: false,
  riskPct: 2.0,
  initialCapital: 1_000_000,
  commissionPct: 0.05,
  slippageBps: 5,
  useSma200Filter: true,
  useObvFilter: true,
  useRvolFilter: true,
  useAntiChase: true,
  useFlatFilter: true,
  useRsFilter: false,
  useExhaustionGuard: true,
  startDate: null,
  endDate: null,
};

export interface BacktestTrade {
  id: number;
  side: "long" | "short";
  entryDate: string;
  exitDate: string;
  entryPrice: number;
  exitPrice: number;
  qty: number;
  entryReason: string;
  exitReason: string;
  pnlRub: number;
  pnlPct: number;
  feesRub: number;
  barsHeld: number;
}

export interface BacktestEquityPoint {
  date: string;
  strategyPct: number;
  buyHoldPct: number;
  drawdownPct: number;
  inPosition: boolean;
}

export interface BacktestOpenPosition {
  side: "long" | "short";
  entryDate: string;
  entryPrice: number;
  currentPrice: number;
  unrealizedPct: number;
  barsHeld: number;
}

export interface BacktestMetrics {
  netProfitPct: number | null;
  buyHoldPct: number | null;
  alphaPct: number | null;
  cagrPct: number | null;
  maxDrawdownPct: number | null;
  buyHoldMaxDrawdownPct: number | null;
  profitFactor: number | null;
  winRatePct: number | null;
  avgWinPct: number | null;
  avgLossPct: number | null;
  payoffRatio: number | null;
  sharpe: number | null;
  sortino: number | null;
  exposurePct: number | null;
  totalTrades: number;
  totalFeesRub: number;
}

export interface BacktestSplitMetrics {
  netProfitPct: number | null;
  buyHoldPct: number | null;
  maxDrawdownPct: number | null;
  profitFactor: number | null;
  tradesCount: number;
}

export interface BacktestResult {
  equityCurve: BacktestEquityPoint[];
  trades: BacktestTrade[];
  openPosition: BacktestOpenPosition | null;
  metrics: BacktestMetrics;
  splitDate: string | null;
  inSample: BacktestSplitMetrics;
  outOfSample: BacktestSplitMetrics;
  oosLowSample: boolean;
  finalEquity: number;
}
