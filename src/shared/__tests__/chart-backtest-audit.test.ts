import { describe, expect, it } from "vitest";
import { computeBacktestMetrics, type MetricsInput } from "../chart-backtest-metrics";
import { runProBacktest } from "../chart-backtest";
import { DEFAULT_BACKTEST_CONFIG, type BacktestConfig, type BacktestEquityPoint, type ChartTf } from "../chart-backtest-types";
import type { BacktestIndicators } from "../chart-backtest";
import type { Candle, IndicatorPoint } from "../indicators";
import { isCryptoTicker, mergeBacktestConfig } from "../../app/components/useChartBacktest";

const dates = (n: number, stepDays = 1): string[] =>
  Array.from({ length: n }, (_, i) => new Date(Date.UTC(2024, 0, 1) + i * stepDays * 86_400_000).toISOString().slice(0, 10));

function curve(pcts: number[], stepDays = 1): BacktestEquityPoint[] {
  return pcts.map((p, i) => ({ date: dates(pcts.length, stepDays)[i]!, strategyPct: p, buyHoldPct: p, drawdownPct: 0, inPosition: false }));
}

function metricsInput(curve_: BacktestEquityPoint[], over: Partial<MetricsInput> = {}): MetricsInput {
  return { equityCurve: curve_, trades: [], initialCapital: 1_000_000, tf: "D", isCrypto: false,
    cashYieldPct: 0, calendarDays: 400, skippedByGapCount: 0, shortHistoryFallback: false,
    isUnsupportedTf: false, ...over };
}

describe("B.3.1 мультипликативный IS/OOS + атрибуция сделок", () => {
  // eq: 1_000_000 → 1_500_000 (split) → 1_800_000: is = 50 %, oos = 20 % (не 30 %).
  const cs = dates(10);
  const c = [0, 1, 2, 3, 4, 5, 6, 50, 65, 80].map((p, i) =>
    ({ date: cs[i]!, strategyPct: p, buyHoldPct: p, drawdownPct: 0, inPosition: false }));
  const splitDate = cs[7]!;
  const straddler = { id: 1, side: "long" as const, entryDate: cs[6]!, exitDate: cs[8]!, entryPrice: 100, exitPrice: 110,
    qty: 10, entryReason: "breakout", exitReason: "exit", pnlRub: 100, pnlPct: 10, feesRub: 1, barsHeld: 2 };
  const m = computeBacktestMetrics(metricsInput(c, {
    trades: [straddler, { ...straddler, id: 2, entryDate: cs[7]!, exitDate: cs[8]! }],
  }));
  it("is = 50 %, oos = 20 % (мультипликативно)", () => {
    expect(m.inSample.netProfitPct).toBeCloseTo(50, 6);
    expect(m.outOfSample.netProfitPct).toBeCloseTo(20, 6);
  });
  it("straddling-сделка не в oos.tradesCount, счётчик = 1", () => {
    expect(m.outOfSample.straddlingTradesCount).toBe(1);
    expect(m.outOfSample.tradesCount).toBe(1);
    expect(m.inSample.tradesCount).toBe(0);
  });
  it("splitDate соответствует floor(len × 0.7)", () => {
    expect(m.splitDate).toBe(splitDate);
  });
});

describe("B.3.2 Sharpe (365 для крипты), Calmar (MAR)", () => {
  const pcts = Array.from({ length: 60 }, (_, i) => 30 * Math.sin(i / 7) + i / 3);
  const c = curve(pcts);
  const plain = computeBacktestMetrics(metricsInput(c));
  const crypto = computeBacktestMetrics(metricsInput(c, { isCrypto: true }));
  it("isCrypto: Sharpe ровно в √(365/252) выше", () => {
    const ratio = crypto.sharpe! / plain.sharpe!;
    expect(ratio).toBeCloseTo(Math.sqrt(365 / 252), 6);
  });
  it("calmarRatio = cagrPct / |maxDrawdownPct|", () => {
    expect(plain.calmarRatio).toBeCloseTo(plain.cagrPct! / Math.abs(plain.maxDrawdownPct!), 9);
  });
  it("без просадки calmar = null", () => {
    const onlyUp = computeBacktestMetrics(metricsInput(curve(Array.from({ length: 60 }, (_, i) => i * 0.5))));
    expect(onlyUp.calmarRatio).toBeNull();
  });
});

describe("B.3.3 Exposure-Matched B&H", () => {
  it("exposure 50 %, B&H +20 %, кэш 0 % → ~ +9.54 %", () => {
    const n = 20;
    const c: BacktestEquityPoint[] = Array.from({ length: n }, (_, i) => ({
      date: dates(n)[i]!,
      strategyPct: 0,
      buyHoldPct: (Math.pow(1.2, i / (n - 1)) - 1) * 100,
      drawdownPct: 0,
      inPosition: i < n / 2,
    }));
    const m = computeBacktestMetrics(metricsInput(c));
    // exposurePct = 50 %; em = 1.2^0.5 − 1 ≈ 9.5445 %.
    expect(m.exposurePct).toBeCloseTo(50, 6);
    expect(m.exposureMatchedPct).toBeCloseTo((Math.sqrt(1.2) - 1) * 100, 1);
  });
  it("exposure 0 % + кэш 10 %/год → ~ +10 % за год", () => {
    const c = curve(Array.from({ length: 13 }, () => 0), 30); // ~360 календарных дней
    const m = computeBacktestMetrics(metricsInput(c, { cashYieldPct: 10, calendarDays: 360 }));
    expect(m.exposureMatchedPct).toBeCloseTo((Math.pow(1.1, 360 / 365.25) - 1) * 100, 1);
  });
});

/* --- Интеграционные кейсы runProBacktest с управляемыми индикаторами --- */

function mkCloses(closes: number[], volume = 1000, stepDays = 1): Candle[] {
  return closes.map((close, i) => ({
    date: dates(closes.length, stepDays)[i]!,
    open: close - 0.25, high: close + 0.5, low: close - 0.5, close, volume,
  }));
}

function inject(breakAt: number | null, closes: Candle[], exitAt: number | null = null): BacktestIndicators {
  return {
    supertrend: closes.map((c, i) => ({ date: c.date, value: c.close - 2, dir: i >= (exitAt ?? Infinity) ? -1 : 1,
      effAtr: 1, flipped: exitAt !== null && i === exitAt })),
    donchian: closes.map((c, i) => ({ date: c.date, entryHigh: c.close - 0.5, entryLow: c.close - 5,
      exitHigh: c.close + 5, exitLow: c.close - 5, mid: c.close, posPct: 50,
      bullBreak: i === breakAt, bearBreak: false, isDropOff: false })),
    ema20: closes.map((c): IndicatorPoint => ({ date: c.date, value: c.close - 1 })),
    sma200: closes.map((c): IndicatorPoint => ({ date: c.date, value: 0 })),
    rsi: closes.map((c) => ({ date: c.date, value: 50, signal: 50, slope: 0 })),
    atr: closes.map((c) => ({ date: c.date, atr: 1, robustAtr: 1, atrPct: 1, volRank: 50, effAtr: 1 })),
    volume: closes.map((c) => ({ date: c.date, volume: c.volume ?? 0, base: 1000, rvol: null, tier: "normal", isUp: true, isCapped: false })),
    obv: null,
  };
}

const rising = (n: number, step = 1, start = 60): number[] => Array.from({ length: n }, (_, i) => start + i * step);

function integrationConfig(over: Partial<BacktestConfig> = {}): BacktestConfig {
  return { ...DEFAULT_BACKTEST_CONFIG, entrySystem: "breakout", useSma200Filter: false, useObvFilter: false,
    useRvolFilter: false, useAntiChase: false, useFlatFilter: false, slippageBps: 0, ...over };
}

describe("B.3.4 gap-guard и Volatility Sizing от open[i + 1]", () => {
  const candles = mkCloses(rising(90, 0.2, 100));
  it("гэп +6 % при ATR 1: вход отменён, skippedByGapCount = 1", () => {
    candles[71]!.open = candles[70]!.close + 6;
    const r = runProBacktest(candles, "D", integrationConfig(), inject(70, candles));
    expect(r.metrics.skippedByGapCount).toBe(1);
    expect(r.trades.filter((t) => t.entryDate === candles[71]!.date)).toHaveLength(0);
  });
  it("умеренный гэп: qty строго от fillPrice (риск 2 % до стопа), без плеча", () => {
    const clean = mkCloses(rising(90, 0.2, 100));
    clean[71]!.open = clean[70]!.close + 0.2; // fill = 100.7; stLine = 98.3; stopDist = 2.4
    const r = runProBacktest(clean, "D",
      integrationConfig({ useVolSizing: true, riskPct: 1, commissionPct: 0 }), inject(70, clean, 75));
    const t = r.trades.find((x) => x.entryDate === clean[71]!.date);
    expect(t).toBeDefined();
    const stopDist = Math.abs(clean[71]!.open - (clean[70]!.close - 2));
    expect(t!.qty).toBeCloseTo((1_000_000 * 0.01) / stopDist, 4);
    expect(t!.qty * t!.entryPrice).toBeLessThanOrEqual(1_000_000 + 1e-6);
  });
  it("гэп ниже Supertrend-линии: вход отменён", () => {
    const clean = mkCloses(rising(90, 0.2, 100));
    clean[71]!.open = clean[70]!.close - 3; // fill < stLine = close − 2
    const r = runProBacktest(clean, "D", integrationConfig(), inject(70, clean));
    expect(r.metrics.skippedByGapCount).toBe(1);
    expect(r.trades).toHaveLength(0);
  });
});

describe("B.3.6 фиксированный warmup при useSma200Filter", () => {
  it("300 баров: кривая со 199-го бара (SMA 200), первая сделка не раньше, fallback = false", () => {
    const candles = mkCloses(rising(300, 0.2, 100));
    const r = runProBacktest(candles, "D", integrationConfig({ useSma200Filter: true }));
    expect(r.metrics.shortHistoryFallback).toBe(false);
    expect(r.equityCurve[0]!.date).toBe(candles[199]!.date);
    for (const t of r.trades) expect(t.entryDate >= candles[199]!.date).toBe(true);
  });
});

describe("B.3.7 ТФ W валиден, M не поддержан", () => {
  const weekly = mkCloses(rising(150, 0.4, 100), 1000, 7);
  it("150 недель на W: isUnsupportedTf = false, есть кривая", () => {
    const r = runProBacktest(weekly, "W" satisfies ChartTf, integrationConfig(), inject(100, weekly));
    expect(r.metrics.isUnsupportedTf).toBe(false);
    expect(r.equityCurve.length).toBeGreaterThan(0);
    expect(Number.isFinite(r.metrics.netProfitPct ?? NaN)).toBe(true);
  });
  it("тот же ряд на M: isUnsupportedTf = true", () => {
    const r = runProBacktest(weekly, "M" satisfies ChartTf, integrationConfig());
    expect(r.metrics.isUnsupportedTf).toBe(true);
  });
});

describe("B.3.8 миграция localStorage + isCrypto", () => {
  it("старый JSON с useExhaustionGuard читается: поле отброшено, cashYieldPct = 0", () => {
    const legacy = JSON.parse('{"useExhaustionGuard":true,"useFlatFilter":true,"riskPct":2}') as Partial<BacktestConfig>;
    const cfg = mergeBacktestConfig(legacy);
    expect("useExhaustionGuard" in cfg).toBe(false);
    expect(cfg.cashYieldPct).toBe(0);
    expect(cfg.useFlatFilter).toBe(true);
  });
  it("cashYieldPct clamp [0..30]", () => {
    expect(mergeBacktestConfig({ cashYieldPct: 99 }).cashYieldPct).toBe(30);
    expect(mergeBacktestConfig({ cashYieldPct: -5 }).cashYieldPct).toBe(0);
    expect(mergeBacktestConfig({ cashYieldPct: Number.NaN }).cashYieldPct).toBe(0);
  });
  it("isCryptoTicker: btc.v = true, SBER.TQBR = false", () => {
    expect(isCryptoTicker("btc.v")).toBe(true);
    expect(isCryptoTicker("SBER.TQBR")).toBe(false);
  });
});

describe("B.2.2 доходность кэша не начисляется на прогреве", () => {
  // 300 баров, warmup 200 (SMA 200) → кривая начинается с 200-го бара.
  const candles = mkCloses(rising(300, 0.1, 100));
  const ind = inject(null, candles);
  ind.sma200 = candles.map((c, i) => ({ date: c.date, value: i >= 200 ? 0 : null }));
  it("equityCurve[0] = 0 % и (1+IS)(1+OOS) = 1+Net при cashYieldPct = 8", () => {
    const r = runProBacktest(candles, "D", integrationConfig({ useSma200Filter: true, cashYieldPct: 8 }), ind);
    expect(r.equityCurve[0]?.strategyPct).toBe(0);
    expect(r.metrics.shortHistoryFallback).toBe(false);
    const product = (1 + (r.inSample.netProfitPct ?? 0) / 100) * (1 + (r.outOfSample.netProfitPct ?? 0) / 100);
    expect(Math.abs(product - (1 + (r.metrics.netProfitPct ?? 0) / 100))).toBeLessThan(1e-4);
  });
});

describe("C1: Total Return в runProBacktest", () => {
  const candles = mkCloses(rising(260, 0.1, 100));
  const dividends = [{ registryCloseDate: candles[220]!.date, value: 5, currency: "RUB" }];
  it("TR включает дивиденд в B&H и стратегию, метаданные попадают в результат", () => {
    const price = runProBacktest(candles, "D", integrationConfig({ useTotalReturn: false }), inject(null, candles), dividends);
    const tr = runProBacktest(candles, "D", integrationConfig({ useTotalReturn: true, divTaxPct: 0 }), inject(null, candles), dividends);
    expect(price.totalReturnMeta?.appliedCount).toBe(0);
    expect(tr.totalReturnMeta?.appliedCount).toBe(1);
    expect(tr.metrics.buyHoldPct).toBeGreaterThan(price.metrics.buyHoldPct ?? 0);
    const product = (1 + (tr.inSample.netProfitPct ?? 0) / 100) * (1 + (tr.outOfSample.netProfitPct ?? 0) / 100);
    expect(Math.abs(product - (1 + (tr.metrics.netProfitPct ?? 0) / 100))).toBeLessThan(1e-4);
  });
});

describe("C1: фильтр RS и стоп-гэп в TR-режиме", () => {
  const days = (n: number): string[] => Array.from({ length: n }, (_, i) =>
    new Date(Date.UTC(2024, 0, 1) + i * 86_400_000).toISOString().slice(0, 10));
  const N = 220, GAP = 160;
  const ds = days(N);
  // Плавный рост → плато → пробой вверх (134.5) → рост до GAP → гэп -10% → снова рост.
  const closes: number[] = [];
  for (let i = 0; i < N; i += 1) {
    if (i < 100) closes.push(100 + i * 0.2);
    else if (i < 110) closes.push(120);
    else if (i === 110) closes.push(134.5);
    else if (i < GAP) closes.push(closes[i - 1]! + 0.3);
    else if (i === GAP) closes.push(closes[i - 1]! * 0.9);
    else closes.push(closes[i - 1]! + 0.3);
  }
  const candles = ds.map((date, i) => ({
    date, open: i === GAP ? closes[i]! : closes[i]! - 0.1, high: closes[i]! + 0.5,
    low: closes[i]! - 0.5, close: closes[i]!, volume: 1000,
  }));
  const dividends = [{ registryCloseDate: ds[GAP]!, value: closes[GAP - 1]! * 0.1, currency: "RUB" }];
  const baseCfg = integrationConfig({ entrySystem: "breakout" });

  it("гэп -10% в день отсечки (D = 10%, tax 0%): Price выбивает стоп, TR удерживает позицию", () => {
    const price = runProBacktest(candles, "D", { ...baseCfg, useTotalReturn: false }, {}, []);
    const tr = runProBacktest(candles, "D", { ...baseCfg, useTotalReturn: true, divTaxPct: 0 }, {}, dividends);
    expect(price.trades.length).toBeGreaterThan(0);
    expect(price.trades[0]!.exitReason).toBe("exit");
    expect(price.trades[0]!.exitDate).toBe(ds[GAP + 1]!);
    expect(tr.totalReturnMeta?.appliedCount).toBe(1);
    expect(tr.trades.length).toBe(0);
    expect(tr.openPosition?.entryDate).toBe(price.trades[0]!.entryDate);
  });

  it("useRsFilter с отрицательным Mansfield блокирует вход и в TR-режиме с дивидендами", () => {
    const cfg = { ...baseCfg, useRsFilter: true, useTotalReturn: true, divTaxPct: 0 };
    const neg = new Map(candles.map((c) => [c.date, -3]));
    const blocked = runProBacktest(candles, "D", cfg, { mansfieldByDate: neg } as never, dividends);
    expect(blocked.totalReturnMeta?.appliedCount).toBe(1);
    expect(blocked.trades.length).toBe(0);
    expect(blocked.openPosition).toBeNull();
    const pos = new Map(candles.map((c) => [c.date, 3]));
    const allowed = runProBacktest(candles, "D", cfg, { mansfieldByDate: pos } as never, dividends);
    expect(allowed.openPosition ?? allowed.trades[0]).toBeTruthy();
  });
});
