/**
 * @fileoverview Типы «Тестера стратегий» Pro 5-Axis (Этап 3): конфиг, сделки,
 * кривая капитала, метрики. Чистые типы без логики.
 */

import type { TotalReturnMeta } from "./chart-total-return";

export type EntrySystem = "combined" | "breakout" | "pullback";
export type ExitSystem = "supertrend" | "donchian20" | "both";
export type ChartTf = "D" | "W" | "M" | "Y";

export interface BacktestConfig {
  entrySystem: EntrySystem;
  /** WFO-сетка C4: "supertrend" — вход только по флипу Supertrend; иначе штатный Donchian 55 + ST-flip. */
  entryMode?: "donchian55" | "supertrend";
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
  /** Macro Regime Filter (M4): блок новых лонг-входов в acute_stress. Дефолт false. */
  useMacroRegimeFilter: boolean;
  /** Годовая доходность свободного кэша, % (0..30): начисляется на незадействованный капитал. */
  cashYieldPct: number;
  /** Режим доходности кэша: "fixed" — cashYieldPct, "ruonia" — кривая RUONIA ЦБ РФ. */
  cashYieldMode?: "fixed" | "ruonia";
  /** Total Return: обратная корректировка свечей под дивиденды/сплиты (TQBR). */
  useTotalReturn: boolean;
  /** НДФЛ с дивидендов, % (0..50) — только при useTotalReturn. */
  divTaxPct: number;
  /** Крипто-тификер (365 торговых дней/год для аннуализации Sharpe/Sortino). Не сохраняется в localStorage. */
  isCrypto?: boolean;
  /** SECID без борда (GMKN…) — для таблицы известных сплитов. Не сохраняется в localStorage. */
  secid?: string;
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
  useFlatFilter: false,
  useRsFilter: false,
  useMacroRegimeFilter: false,
  cashYieldPct: 0,
  cashYieldMode: "fixed",
  useTotalReturn: true,
  divTaxPct: 13,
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
  /** Calmar (MAR): CAGR / |MaxDD|; null при некорректном CAGR или отсутствии просадки. */
  calmarRatio: number | null;
  /** Пассивный аналог с той же долей времени в рынке и доходностью кэша. */
  exposureMatchedPct: number | null;
  exposurePct: number | null;
  totalTrades: number;
  totalFeesRub: number;
  /** Входов отменено gap-guard'ом (гэп > 1.5 × riskAtr или fill за Supertrend-линией). */
  skippedByGapCount: number;
  /** sma200 недоступен (< period + 20 баров) — фильтр заменён на ema20 > sma50. */
  shortHistoryFallback: boolean;
  /** ТФ M/Y: календарная нормировка не валидна — баннер в UI. */
  isUnsupportedTf: boolean;
  /** Доля шагов окна, покрытая кривой RUONIA (0..100); null — режим fixed / нет кривой. */
  ruoniaCoveragePct: number | null;
  /** Лонг-входов, отменённых Macro Regime Filter (acute_stress): счётчик баров с отменённым сигналом, не уникальных сделок; 0 — фильтр выключен. */
  skippedByMacroCount: number;
  /** Доля активных баров с найденным макро-режимом (0..100); null — нет ряда режима. */
  macroCoveragePct: number | null;
}

export interface BacktestSplitMetrics {
  netProfitPct: number | null;
  buyHoldPct: number | null;
  maxDrawdownPct: number | null;
  profitFactor: number | null;
  tradesCount: number;
  /** Сделки, открытые в IS и закрытые в OOS (не приписаны ни одному участку). */
  straddlingTradesCount: number;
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
  /** Метаданные Total Return (учтённые дивиденды, сплиты, предупреждения). */
  totalReturnMeta?: TotalReturnMeta;
}
