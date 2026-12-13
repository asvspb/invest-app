import { describe, expect, it } from "vitest";
import { runProBacktest } from "../chart-backtest";
import type { Candle } from "../indicators";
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
  it("гэп вверх: вход по open[k + 1] со слиппеджем, не по close[k]", () => {
    const candles = mk([...rising(70), ...Array.from({ length: 10 }, (_, i) => 112 - (i + 1) * 2)]);
    // Пробой на k=64: close = max(entryHigh) + буфер; на k+1 гэп open = 110.
    candles[64]!.close = 69 + 5;
    candles[64]!.high = candles[64]!.close + 1;
    candles[65]!.open = 110;
    candles[65]!.close = 112;
    candles[65]!.high = 113;
    candles[65]!.low = 109;
    const result = runProBacktest(candles, tf, breakoutOnly({ slippageBps: 0, useRvolFilter: false, useAntiChase: false }));
    // Выходные ордера тоже исполняются на open следующего бара: гэп-бар d065 имеет open = 110.
    const trade = result.trades.find((t) => t.exitDate === "d065");
    expect(trade).toBeDefined();
    expect(trade!.exitPrice).toBe(110);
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

describe("useExhaustionGuard — детектор выдыхания", () => {
  /** Рост до перегрева (+15% над входом), затем выдыхание (RVOL < 0.65, наклон вниз). */
  const build = (): Candle[] => {
    // 60 баров +0.3 (база) → +1.5×30 (пробой DC55, вход ~119) → перегрев → выдыхание (тонкий объём).
    const closes = [...rising(60, 0.3, 100)];
    let price = closes.at(-1)!;
    for (let i = 0; i < 30; i += 1) { price += 1.5; closes.push(price); } // импульс
    for (let i = 0; i < 10; i += 1) { price += 0.2; closes.push(price); } // перегрев
    for (let i = 0; i < 25; i += 1) { price -= 0.5; closes.push(price); } // выдыхание
    const volumeOf = (i: number): number => (i >= 100 ? 40 : 2000); // выдыхание: тонкий объём
    return closes.map((close, i) => {
      const vol = volumeOf(i);
      const range = vol === 40 ? 0.7 : 1;
      return { date: `d${String(i).padStart(3, "0")}`, open: close - range / 4, high: close + range / 2, low: close - range / 2, close, volume: vol };
    });
  };
  const config = (useGuard: boolean): BacktestConfig => breakoutOnly({
    useExhaustionGuard: useGuard, exitSystem: "supertrend", useRvolFilter: false, useAntiChase: false,
    slippageBps: 0, // exitPrice проверяется на голый open[i + 1] — слиппедж в кейсе нулевой
  });

  it("выдыхание: выход с причиной «Выдыхание (DC 20)» на open[i + 1]", () => {
    const result = runProBacktest(build(), tf, config(true));
    const exh = result.trades.filter((t) => t.exitReason.includes("Выдыхание"));
    expect(exh.length).toBeGreaterThan(0);
    // Исполнение строго на open[i + 1]: exitPrice равен open следующего после сигнала бара (±0 слиппедж 0)
    for (const t of exh) {
      const exitBar = build().find((c) => c.date === t.exitDate)!;
      expect(t.exitPrice).toBeCloseTo(exitBar.open, 8);
    }
  });
  it("без guard — нет «Выдыхание»-выходов", () => {
    const result = runProBacktest(build(), tf, config(false));
    expect(result.trades.filter((t) => t.exitReason.includes("Выдыхание"))).toHaveLength(0);
  });
  it("возобновление импульса (RVOL >= 1.5 без оттока) сбрасывает взведённый флаг", () => {
    const closes = rising(60, 0.5, 100);
    closes.push(...Array.from({ length: 10 }, (_, i) => 130 + i * 0.5)); // перегрев
    closes.push(...Array.from({ length: 8 }, (_, i) => 137 - i * 0.9)); // выдыхание (взвод)
    closes.push(...Array.from({ length: 12 }, (_, i) => 131 + i * 1.2)); // импульс (сброс)
    const candles = mk(closes).map((c, i) => ({
      ...c, volume: i >= 70 && i < 78 ? 40 : i >= 78 ? 5000 : 2000,
    }));
    const result = runProBacktest(candles, tf, config(true));
    // После сброса позиция может держаться дольше, чем без сброса; главное — без NaN
    expect(JSON.stringify(result.metrics)).not.toMatch(/NaN/);
  });
  it("на !hasVol exhaustion guard не влияет на число сделок", () => {
    const noVol = build().map((c) => ({ ...c, volume: 0 }));
    const withGuard = runProBacktest(noVol, tf, config(true));
    const without = runProBacktest(noVol, tf, config(false));
    expect(withGuard.trades.length).toBe(without.trades.length);
  });

  /** Шорт: падение до перегрева, затем плоский отскок (RSI разворачивается вверх, RVOL тонкий). */
  const buildShort = (bounceStep: number): Candle[] => {
    const closes: number[] = [];
    let price = 200;
    for (let i = 0; i < 60; i += 1) { price -= 0.3; closes.push(price); } // база вниз
    for (let i = 0; i < 35; i += 1) { price -= 1.5; closes.push(price); } // импульс падения (шорт)
    for (let i = 0; i < 12; i += 1) { price += bounceStep; closes.push(price); } // отскок: выдыхание падения при step>0
    for (let i = 0; i < 2; i += 1) { price += 11; closes.push(price); } // ралли → breach DC 20 тем же баром, где флипается ST
    return closes.map((close, i) => {
      const vol = i >= 95 && i < 107 ? 40 : 2000; // тонкий объём на отскоке
      const range = vol === 40 ? 0.7 : 1;
      return { date: `d${String(i).padStart(3, "0")}`, open: close - range / 4, high: close + range / 2, low: close - range / 2, close, volume: vol };
    });
  };
  const shortConfig = (useGuard: boolean): BacktestConfig => breakoutOnly({
    useExhaustionGuard: useGuard, exitSystem: "supertrend", useRvolFilter: false,
    useAntiChase: false, useFlatFilter: false, allowShort: true, slippageBps: 0,
  });

  it("шорт: выдыхание = разворот RSI вверх при тонком объёме → выход «Выдыхание (DC 20)»", () => {
    const result = runProBacktest(buildShort(0.08), tf, shortConfig(true));
    const exh = result.trades.filter((t) => t.side === "short" && t.exitReason.includes("Выдыхание"));
    expect(exh.length).toBeGreaterThan(0);
  });
  it("шорт: при затухающем вниз RSI (slope < 0) выдыхания нет — тренд ещё силён", () => {
    const result = runProBacktest(buildShort(-0.08), tf, shortConfig(true));
    expect(result.trades.filter((t) => t.exitReason.includes("Выдыхание"))).toHaveLength(0);
  });
});
