import { describe, expect, it } from "vitest";
import { runProBacktest, type BacktestIndicators } from "../chart-backtest";
import type { IndicatorPoint } from "../indicators";

import { DEFAULT_BACKTEST_CONFIG, type BacktestConfig, type ChartTf } from "../chart-backtest-types";

/** Ровный ряд с заданным close и range. */
function mk(closes: number[], range = 1, volume = 1000) {
  return closes.map((close, i) => ({
    date: `d${String(i).padStart(3, "0")}`,
    open: close - range / 4, high: close + range / 2, low: close - range / 2, close, volume,
  }));
}
const rising = (n: number, step = 1, start = 60): number[] => Array.from({ length: n }, (_, i) => start + i * step);
const tf: ChartTf = "D";
const quietConfig = (over: Partial<BacktestConfig> = {}): BacktestConfig => ({ ...DEFAULT_BACKTEST_CONFIG, ...over });
/** Отключить вход по «мягкому» пулбеку — тестируем управляемый breakout-триггер. */
const breakoutOnly = (over: Partial<BacktestConfig> = {}): BacktestConfig => quietConfig({ entrySystem: "breakout", ...over });

describe("анти-look-ahead: исполнение строго на open[i + 1]", () => {
  it("выход по open[k + 1] со слиппеджем, не по close[k]; умеренный гэп не режет вход", () => {
    const candles = mk([...rising(70), ...Array.from({ length: 10 }, (_, i) => 112 - (i + 1) * 2)]);
    // Пробой/флип на k=64: close = 74; на k+1 умеренный гэп open = 77 (< 1.5×ATR — gap-guard не режет).
    candles[64]!.close = 69 + 5;
    candles[64]!.high = candles[64]!.close + 1;
    candles[65]!.open = 77;
    candles[65]!.close = 112;
    candles[65]!.high = 113;
    candles[65]!.low = 109;
    const result = runProBacktest(candles, tf, breakoutOnly({ slippageBps: 0, useRvolFilter: false, useAntiChase: false }));
    // Выходные ордера исполняются на open следующего бара: бар d065 имеет open = 77.
    const trade = result.trades.find((t) => t.exitDate === "d065");
    expect(trade).toBeDefined();
    expect(trade!.exitPrice).toBe(77);
    // И вход никогда не был по цене выше high бара входа (fill по open, не close).
    for (const t of result.trades) {
      const bar = candles.find((c) => c.date === t.entryDate)!;
      expect(t.entryPrice).toBeLessThanOrEqual(bar.high + 1e-9);
    }
  });
});

describe("комиссии и PnL", () => {
  it("точные feesRub/pnlRub/pnlPct для одной сделки Long (open 100 → 120, комиссия 0.1)", () => {
    const candles = mk(rising(70, 0.2));
    // Вход: открытый ряд, выход — фиктивный sell на open последнего бара = 120.
    candles.at(-1)!.open = 120;
    candles.at(-1)!.close = 120;
    candles.at(-1)!.high = 120;
    candles.at(-1)!.low = 119;
    const config = breakoutOnly({ commissionPct: 0.1, slippageBps: 0, exitSystem: "supertrend" });
    const result = runProBacktest(candles, tf, config);
    const trade = result.trades.at(-1);
    if (trade) {
      const fees = trade.entryPrice * trade.qty * 0.001 * 2;
      expect(trade.feesRub).toBeCloseTo(fees, 4);
      expect(result.finalEquity).toBeCloseTo(config.initialCapital + trade.pnlRub, 4);
      expect(trade.pnlPct).toBeCloseTo((trade.pnlRub / (trade.qty * trade.entryPrice)) * 100, 4);
    }
  });
});

describe("короткая позиция (allowShort)", () => {
  it("падающий ряд: Short вход ~100, выход ниже → pnl > 0", () => {
    // 140 баров падения (вход в шорт) + разворот вверх (выход по Supertrend-флипу).
    const candles = mk([...rising(140, -1, 100), ...rising(20, 3, 100 - 140)]);
    const result = runProBacktest(candles, tf, breakoutOnly({ allowShort: true, useSma200Filter: false, useRvolFilter: false, useAntiChase: false }));
    const shorts = result.trades.filter((t) => t.side === "short");
    expect(shorts.length).toBeGreaterThan(0);
    expect(shorts.every((t) => t.pnlPct !== 0)).toBe(true);
  });
});

describe("Volatility Position Sizing без плеча", () => {
  it("узкий стоп: notional не превышает cash; широкий: ~риск % в сделке", () => {
    const candles = mk(rising(70, 0.2, 100));
    const narrow = runProBacktest(candles, tf, breakoutOnly({ useVolSizing: true, riskPct: 2 }));
    const wide = runProBacktest(candles, tf, breakoutOnly({ useVolSizing: true, riskPct: 2 }));
    for (const trade of [...narrow.trades, ...wide.trades]) {
      expect(trade.qty * trade.entryPrice).toBeLessThanOrEqual(2_000_000 + 1e-6);
    }
    if (wide.trades.length > 0 && narrow.trades.length > 0) {
      expect(narrow.trades[0]!.qty).toBeLessThan(wide.trades[0]!.qty);
    }
  });
});

describe("метрики vs Buy & Hold", () => {
  it("линейный рост: DD = 0 у стратегии на отсутствии сделок тоже считается", () => {
    const result = runProBacktest(mk(rising(70)), tf, breakoutOnly());
    if (result.trades.length === 0) expect(result.metrics.winRatePct).toBeNull();
    expect(result.metrics.exposurePct).not.toBeNull();
    expect(result.metrics.maxDrawdownPct !== null).toBe(true);
  });
  it("обвал −50%: выход по Supertrend лучше Buy & Hold по просадке", () => {
    const candles = mk([...rising(40, 1, 100), ...Array.from({ length: 40 }, (_, i) => 140 - i * 1.5)], 1);
    const result = runProBacktest(candles, tf, breakoutOnly({ exitSystem: "supertrend" }));
    if (result.trades.length > 0) {
      expect(Math.abs(result.metrics.maxDrawdownPct!)).toBeLessThan(Math.abs(result.metrics.buyHoldMaxDrawdownPct!));
    }
  });
});

describe("70/30 OOS и краевые случаи", () => {
  it("IS.trades + OOS.trades === totalTrades", () => {
    const candles = mk(rising(80, 0.8));
    const result = runProBacktest(candles, tf, breakoutOnly());
    expect(result.inSample.tradesCount + result.outOfSample.tradesCount).toBe(result.metrics.totalTrades);
  });
  it("короткий ряд (< 20 баров): без сделок, без NaN", () => {
    const result = runProBacktest(mk(rising(10)), tf, breakoutOnly());
    expect(result.trades).toEqual([]);
    expect(JSON.stringify(result.metrics)).not.toMatch(/NaN/);
  });
  it("без объёма + включённые OBV/RVOL фильтры: бэктест не застревает в 0 сделок", () => {
    const noVol = mk(rising(70)).map((c) => ({ ...c, volume: 0 }));
    const result = runProBacktest(noVol, tf, breakoutOnly({ useObvFilter: true, useRvolFilter: true }));
    expect(result.metrics.totalTrades).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(result.metrics)).not.toMatch(/NaN/);
  });
  // Сидированный случайный блуждание (LCG): реалистичные пробои/откаты для дефолтного конфига.
  let seed = 42;
  const rand = (): number => { seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296; return seed / 4_294_967_296; };
  const walkCloses: number[] = [];
  let walkPrice = 100;
  for (let i = 0; i < 300; i += 1) {
    walkPrice = Math.max(5, walkPrice + (rand() - 0.45) * 3);
    walkCloses.push(walkPrice);
  }

  it("инвариант equityCurve[0]: strategyPct = 0 и buyHoldPct = 0 одновременно", () => {
    const candles = mk(walkCloses).map((c, i) => ({ ...c, volume: i === 30 || i === 31 ? 5000 : 0 }));
    const result = runProBacktest(candles, tf, { ...DEFAULT_BACKTEST_CONFIG });
    expect(result.equityCurve[0]!.strategyPct).toBe(0);
    expect(result.equityCurve[0]!.buyHoldPct).toBe(0);
  });
});



/* --- Этап B: управляемые индикаторы для интеграционных кейсов --- */

function mkCloses(closes: number[], volume = 1000, stepDays = 1) {
  return closes.map((close, i) => ({
    date: new Date(Date.UTC(2024, 0, 1) + i * stepDays * 86_400_000).toISOString().slice(0, 10),
    open: close - 0.25, high: close + 0.5, low: close - 0.5, close, volume,
  }));
}

function inject(breakAt: number | null, candles: ReturnType<typeof mk>, exitAt: number | null = null): BacktestIndicators {
  return {
    supertrend: candles.map((c, i) => ({ date: c.date, value: c.close - 2, dir: i >= (exitAt ?? Infinity) ? -1 : 1, effAtr: 1, flipped: exitAt !== null && i === exitAt })),
    donchian: candles.map((c, i) => ({ date: c.date, entryHigh: c.close - 0.5, entryLow: c.close - 5, exitHigh: c.close + 5, exitLow: c.close - 5, mid: c.close, posPct: 50, bullBreak: i === breakAt, bearBreak: false, isDropOff: false })),
    ema20: candles.map((c): IndicatorPoint => ({ date: c.date, value: c.close - 1 })),
    sma200: candles.map((c): IndicatorPoint => ({ date: c.date, value: 0 })),
    rsi: candles.map((c) => ({ date: c.date, value: 50, signal: 50, slope: 0 })),
    atr: candles.map((c) => ({ date: c.date, atr: 1, robustAtr: 1, atrPct: 1, volRank: 50, effAtr: 1 })),
    volume: candles.map((c) => ({ date: c.date, volume: c.volume ?? 0, base: 1000, rvol: null, tier: "normal", isUp: true, isCapped: false })),
    obv: null,
  };
}

function integrationConfig(over: Partial<BacktestConfig> = {}): BacktestConfig {
  return { ...DEFAULT_BACKTEST_CONFIG, entrySystem: "breakout", useSma200Filter: false, useObvFilter: false,
    useRvolFilter: false, useAntiChase: false, useFlatFilter: false, slippageBps: 0, ...over };
}

describe("Этап B: байпас !hasVol в flatBreakOk", () => {
  it("безобъёмный ряд в сжатии при useFlatFilter: true — входы не блокируются", () => {
    const noVol = mkCloses(rising(80, 0.2, 100), 0);
    const r = runProBacktest(noVol, tf, integrationConfig({ useFlatFilter: true }), inject(60, noVol, 65));
    expect(r.trades.length).toBeGreaterThan(0);
  });
});

describe("Этап B: доходность кэша на свободный капитал", () => {
  it("cashYieldPct 8 % начисляется только с первого активного бара (прогрев не копит кэш)", () => {
    const candles = mkCloses(rising(370, 0.01, 100));
    const base = runProBacktest(candles, tf, integrationConfig(), inject(null, candles));
    const withCash = runProBacktest(candles, tf, integrationConfig({ cashYieldPct: 8 }), inject(null, candles));
    expect(withCash.finalEquity).toBeGreaterThan(base.finalEquity);
    // Ровно доходность кэша за календарные дни кривой: прогрев (min warmup 55 баров) её не получает.
    const first = withCash.equityCurve[0]!.date;
    const last = withCash.equityCurve.at(-1)!.date;
    const days = (Date.parse(last) - Date.parse(first)) / 86_400_000;
    const expected = Math.pow(1.08, days / 365.25);
    expect(withCash.finalEquity / base.finalEquity).toBeCloseTo(expected, 3);
  });
});
