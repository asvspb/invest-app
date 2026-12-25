/**
 * @fileoverview Тесты Этапа M4: MR1–MR3 (макро-режим), BT-M1..M3 (интеграция в
 * runProBacktest), MC1–MC2 + regex-замок (chart-macro-context).
 */

import { describe, expect, it } from "vitest";
import type { Candle } from "../indicators";
import type { BacktestIndicators } from "../chart-backtest";
import { DEFAULT_BACKTEST_CONFIG, type BacktestConfig } from "../chart-backtest-types";
import { runProBacktest } from "../chart-backtest";
import {
  computeMacroRegimeSeries, type MacroRegimePoint, type RegimeInputSeries,
} from "../macro-regime-series";
import { buildChartMacroContext, CHART_MACRO_GUIDE_TEXT, CHART_MACRO_UNAVAILABLE_TEXT } from "../chart-macro-context";
import { assembleSystemicStress, evaluateMoneyLiquidityAxis, evaluateZcycCurveAxis } from "../systemic-stress";
import { computeMarketBreadth } from "../market-breadth";

const EARLY = "2025-01-01";
const D1 = "2026-03-10";
const D2 = "2026-03-11";
/** EARLY + N дней: ось перекрывает D1/D2; rolling 252d BRENT_RUB проверяется на полной оси. */
const AXIS_COUNT = 440;
const dayBefore = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

function flatSeries(count: number, value: number, start = EARLY): RegimeInputSeries[] {
  const base = Date.parse(`${start}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => ({
    date: new Date(base + i * 86_400_000).toISOString().slice(0, 10), close: value,
  }));
}

function seriesWith(values: Array<[string, number]>): RegimeInputSeries[] {
  return values.map(([date, close]) => ({ date, close }));
}

function baseInputs(): Parameters<typeof computeMacroRegimeSeries>[0] {
  return {
    imoex: flatSeries(AXIS_COUNT, 2800),
    keyRate: flatSeries(AXIS_COUNT, 16),
    ru02y: flatSeries(AXIS_COUNT, 12),
    ru10y: flatSeries(AXIS_COUNT, 13),
    rusfar: flatSeries(AXIS_COUNT, 16),
    brent: flatSeries(AXIS_COUNT, 70),
    usdrub: flatSeries(AXIS_COUNT, 90),
    breadth: [],
  };
}

function regimeByDate(inputs: Parameters<typeof computeMacroRegimeSeries>[0]): Map<string, MacroRegimePoint> {
  return new Map(computeMacroRegimeSeries(inputs).map((p) => [p.date, p]));
}

describe("MR1: строго 0 look-ahead bias", () => {
  it("инверсия КБД на дату читает только строго предшествующие наблюдения", () => {
    const inputs = baseInputs();
    // 2026-03-09: 10Y−2Y = −1.0 п.п.; 2026-03-10: уже +2.0 п.п.
    inputs.ru10y = seriesWith([[EARLY, 13], ["2026-03-09", 11.0], [D1, 14.0]]);
    inputs.ru02y = seriesWith([[EARLY, 12], ["2026-03-09", 12.0], [D1, 12.0]]);
    const byDate = regimeByDate(inputs);
    expect([byDate.get(D1)?.flags.zcycInverted, byDate.get(D2)?.flags.zcycInverted]).toEqual([true, false]);
  });
  it("обвал cb.f на дату D не виден на D и срабатывает только на D+1", () => {
    const inputs = baseInputs();
    inputs.brent = flatSeries(AXIS_COUNT, 70).map((p) => (p.date === D1 ? { ...p, close: 20 } : p));
    const byDate = regimeByDate(inputs);
    // На D читается close(D−1)=70 → 6300 — не шок; на D+1 читается 20 → шок.
    expect([byDate.get(D1)?.flags.brentRubShock, byDate.get(D2)?.flags.brentRubShock]).toEqual([false, true]);
  });
});

describe("MR2: rolling backward 252-дневное окно BRENT_RUB (полная ось)", () => {
  it("260 дней 6000 → падение до 4000: до падения false, на дне после падения true", () => {
    const inputs = baseInputs();
    inputs.usdrub = flatSeries(264, 60);
    inputs.imoex = flatSeries(264, 2800);
    // Падение cb.f датировано предпоследним днём оси → видно строго на последнем дне;
    // rolling backward 252-окно = prev 252 точек (6000), без будущих значений.
    const axisLast = inputs.imoex.at(-1)!.date;
    const dropDate = dayBefore(axisLast, 1);
    inputs.brent = flatSeries(264, 100).map((p) => (p.date === dropDate ? { ...p, close: 66.667 } : p));
    const points = computeMacroRegimeSeries(inputs);
    expect([points.at(-2)?.flags.brentRubShock, points.at(-1)?.flags.brentRubShock]).toEqual([false, true]);
  });
  it("менее 60 точек в окне — brentRubShock = false", () => {
    const inputs = baseInputs();
    inputs.imoex = flatSeries(30, 2800, "2026-01-01");
    inputs.brent = flatSeries(30, 100, "2026-01-01");
    inputs.usdrub = flatSeries(30, 60, "2026-01-01");
    for (const point of computeMacroRegimeSeries(inputs)) expect(point.flags.brentRubShock).toBe(false);
  });
});

describe("MR3: классификация режимов", () => {
  const LAST = flatSeries(AXIS_COUNT, 0).at(-1)!.date;
  const PREV = dayBefore(LAST, 1);

  /** Перебить значения ряда на конкретных датах (плоская база сохранена). */
  function bump(series: readonly RegimeInputSeries[], dates: string[], value: number): RegimeInputSeries[] {
    const set = new Set(dates);
    return series.map((p) => (set.has(p.date) ? { ...p, close: value } : p));
  }

  function withBreadth(inputs = baseInputs()) {
    inputs.breadth = [{ date: LAST, pctAboveSma50: 80, sma50Eligible: 12 }];
    return computeMacroRegimeSeries(inputs).at(-1)!;
  }
  it("breadthCollapse → acute_stress", () => {
    const inputs = baseInputs();
    inputs.breadth = [{ date: LAST, pctAboveSma50: 20, sma50Eligible: 12 }];
    const point = computeMacroRegimeSeries(inputs).at(-1)!;
    expect([point.flags.breadthCollapse, point.regime]).toEqual([true, "acute_stress"]);
  });
  it("2 флага без breadth → acute_stress (RUSFAR дня LAST — exact match, close[i])", () => {
    const inputs = baseInputs();
    // zcyc: наблюдения до LAST (строгий prior ЦБ-рядов); liquidity: RUSFAR последних
    // 3 дат оси — exact match на d (закрытие MOEX); KEYRATE — строгий as-of.
    inputs.ru10y = bump(inputs.ru10y, [PREV], 11.0);
    inputs.ru02y = bump(inputs.ru02y, [PREV], 12.0);
    inputs.rusfar = bump(inputs.rusfar, [LAST, PREV, dayBefore(LAST, 2)], 16.5);
    const point = withBreadth(inputs);
    expect([point.activeFlagsCount, point.regime]).toEqual([2, "acute_stress"]);
  });
  it("1 флаг → elevated; 0 флагов → calm", () => {
    const oneFlag = baseInputs();
    oneFlag.ru10y = bump(oneFlag.ru10y, [PREV], 11.0);
    oneFlag.ru02y = bump(oneFlag.ru02y, [PREV], 12.0);
    const elevated = withBreadth(oneFlag);
    expect([elevated.activeFlagsCount, elevated.regime]).toEqual([1, "elevated"]);
    const calm = withBreadth();
    expect([calm.activeFlagsCount, calm.regime]).toEqual([0, "calm"]);
  });
});

/* --------------------------- BT-M1 / M2 / M3 --------------------------- */

const FILTERS_OFF = {
  useSma200Filter: false, useObvFilter: false, useRvolFilter: false,
  useAntiChase: false, useFlatFilter: false, useRsFilter: false,
};


function testConfig(patch: Partial<BacktestConfig> = {}): BacktestConfig {
  return { ...DEFAULT_BACKTEST_CONFIG, ...FILTERS_OFF, entrySystem: "breakout", ...patch };
}

const BAR_ENTRY = 60;
const BAR_EXIT = 70;
const BAR_REENTRY = 75;
/** Flip Supertrend на бар раньше сигнала (flip сам по себе — сигнал выхода). */
const BAR_FLIP_UP_1 = BAR_ENTRY - 1;
const BAR_FLIP_DOWN = BAR_EXIT;
const BAR_FLIP_UP_2 = BAR_REENTRY - 1;

/** 90 баров: вход-сигнал на 60, выход на 70, повторный вход-сигнал на 75. */
function cycleFixture(): { candles: Candle[]; indicators: BacktestIndicators } {
  const candles: Candle[] = Array.from({ length: 90 }, (_, i) => {
    const close = i >= BAR_ENTRY ? 105 + (i - BAR_ENTRY) : 100;
    const date = new Date(Date.parse("2026-01-01T00:00:00Z") + i * 86_400_000).toISOString().slice(0, 10);
    return { date, open: close - 0.5, high: close + 0.5, low: close - 1, close, volume: 1000 };
  });
  const st = candles.map((c, i) => ({
    date: c.date, value: 95, effAtr: 1,
    dir: (i >= BAR_EXIT && i < BAR_FLIP_UP_2 ? -1 : 1) as 1 | -1,
    flipped: i === BAR_FLIP_UP_1 || i === BAR_FLIP_DOWN || i === BAR_FLIP_UP_2,
  }));
  const dc = candles.map((c, i) => ({
    date: c.date, entryHigh: 101, entryLow: 99, exitHigh: 104, exitLow: 96, mid: 100, posPct: 50,
    bullBreak: i === BAR_ENTRY || i === BAR_REENTRY, bearBreak: false, isDropOff: false,
  }));
  return { candles, indicators: baseIndicators(candles, st, dc) };
}

/** Прогретые индикаторы-болванки: сигналы определяются st/dc, остальное нейтрально. */
function baseIndicators(candles: readonly Candle[], st: BacktestIndicators["supertrend"], dc: BacktestIndicators["donchian"]): BacktestIndicators {
  return {
    supertrend: st,
    donchian: dc,
    ema20: candles.map((c) => ({ date: c.date, value: 100 })),
    sma200: candles.map((c) => ({ date: c.date, value: 100 })),
    rsi: candles.map((c) => ({ date: c.date, value: 50, signal: 50, slope: 0 })),
    atr: candles.map((c) => ({ date: c.date, atr: 1, robustAtr: 1, atrPct: 1, volRank: 50, effAtr: 1 })),
    volume: candles.map((c) => ({
      date: c.date, volume: c.volume ?? 0, base: 1000, rvol: 2,
      tier: "high" as const, isUp: true, isCapped: false, isIncomplete: true,
    })),
    obv: null,
  };
}

const NO_FLAGS = { zcycInverted: false, liquidityStress: false, brentRubShock: false, breadthCollapse: false };

function macroSeriesFor(candles: readonly Candle[], acuteBars: readonly number[]): MacroRegimePoint[] {
  return candles.map((c, i) => ({
    date: c.date, regime: acuteBars.includes(i) ? "acute_stress" : "calm",
    flags: { ...NO_FLAGS }, activeFlagsCount: 0,
  }));
}

describe("BT-M1/M2: Macro Regime Filter в runProBacktest (лонг)", () => {
  it("BT-M1: acute_stress отменяет новые лонг-входы, выходы и открытые позиции не трогает", () => {
    const { candles, indicators } = cycleFixture();
    const config = testConfig();
    const baseline = runProBacktest(candles, "D", config, indicators);
    // Baseline: вход на open[61], выход по Supertrend на open[71], повторный вход на open[76].
    expect([baseline.metrics.totalTrades, baseline.metrics.skippedByMacroCount]).toEqual([1, 0]);
    expect(baseline.openPosition).not.toBeNull();

    // acute_stress на баре внутри позиции (65) и на дне повторного входа (75):
    // входы отменены, выход на 71 исполнен как раньше, позиция не закрыта принудительно.
    const macro = macroSeriesFor(candles, [65, BAR_REENTRY]);
    const filtered = runProBacktest(candles, "D", { ...config, useMacroRegimeFilter: true }, indicators, [], [], macro);
    expect([filtered.metrics.skippedByMacroCount, filtered.metrics.totalTrades]).toEqual([1, 1]);
    expect(filtered.trades[0]?.exitDate).toBe(candles[BAR_EXIT + 1]!.date);
    expect(filtered.openPosition).toBeNull();
    expect(filtered.metrics.macroCoveragePct).toBe(100);
  });
  it("BT-M2: дефолт false; без macroRegime skippedByMacroCount=0, macroCoveragePct=null", () => {
    expect(DEFAULT_BACKTEST_CONFIG.useMacroRegimeFilter).toBe(false);
    const { candles, indicators } = cycleFixture();
    const res = runProBacktest(candles, "D", testConfig({ useMacroRegimeFilter: true }), indicators);
    expect([res.metrics.skippedByMacroCount, res.metrics.macroCoveragePct]).toEqual([0, null]);
  });
});

describe("BT-M3: шорт НЕ блокируется в acute_stress", () => {
  /** Шорт-вариант: плоский ряд 100, ST вниз с бара 59, bearBreak на баре 60 (гэп = 0). */
  function shortFixture(): { candles: Candle[]; indicators: BacktestIndicators } {
    const candles: Candle[] = Array.from({ length: 90 }, (_, i) => ({
      date: new Date(Date.parse("2026-01-01T00:00:00Z") + i * 86_400_000).toISOString().slice(0, 10),
      open: 100, high: 100.5, low: 99.5, close: 100, volume: 1000,
    }));
    const st = candles.map((c, i) => ({
      date: c.date, value: 105, effAtr: 1,
      dir: (i >= BAR_ENTRY ? -1 : 1) as 1 | -1, flipped: i === BAR_ENTRY - 1,
    }));
    const dc = candles.map((c, i) => ({
      date: c.date, entryHigh: 101, entryLow: 99, exitHigh: 104, exitLow: 96, mid: 100, posPct: 50,
      bullBreak: false, bearBreak: i === BAR_ENTRY, isDropOff: false,
    }));
    return { candles, indicators: baseIndicators(candles, st, dc) };
  }
  it("acute_stress в день шорт-сигнала не отменяет вход в шорт", () => {
    const { candles, indicators } = shortFixture();
    const config = testConfig({ allowShort: true });
    const baseline = runProBacktest(candles, "D", config, indicators);
    expect(baseline.openPosition?.side).toBe("short");
    const macro = macroSeriesFor(candles, [BAR_ENTRY]);
    const filtered = runProBacktest(candles, "D", { ...config, useMacroRegimeFilter: true }, indicators, [], [], macro);
    expect([filtered.metrics.skippedByMacroCount, filtered.openPosition?.side]).toEqual([0, "short"]);
  });
});

/* ------------------------------ MC1 / MC2 ------------------------------ */

function stressSnapshot() {
  return assembleSystemicStress("2026-01-20", [
    evaluateZcycCurveAxis({ ru02yPct: 12, ru10yPct: 13, slope10y2yPp: 1, delta20dMaxPp: 0.1 }),
    evaluateMoneyLiquidityAxis(0.1),
  ]);
}

function candleSeries(count: number, value: number): Candle[] {
  return flatSeries(count, value).map((p) => ({ ...p, open: p.close, high: p.close, low: p.close }));
}

describe("MC1/MC2 + regex-замок: buildChartMacroContext", () => {
  const breadthSnapshot = computeMarketBreadth(candleSeries(70, 2800), {
    "SBER.TQBR": candleSeries(70, 120),
  }, 25);
  it("MC1: собирает нейтральный заголовок и теги из обоих источников", () => {
    const ctx = buildChartMacroContext(stressSnapshot(), breadthSnapshot);
    expect(ctx.available).toBe(true);
    expect(ctx.headline.includes("Фон") && ctx.headline.includes("Ширина")).toBe(true);
    expect(ctx.tags.length).toBeGreaterThan(0);
    expect(ctx.guideText).toBe(CHART_MACRO_GUIDE_TEXT);
  });
  it("MC2: graceful degradation — один из источников null; оба — «временно недоступен»", () => {
    const onlyStress = buildChartMacroContext(stressSnapshot(), null);
    const onlyBreadth = buildChartMacroContext(null, breadthSnapshot);
    const bothNull = buildChartMacroContext(null, null);
    expect(onlyStress.available && onlyStress.headline.includes("Фон")).toBe(true);
    expect(onlyBreadth.available && onlyBreadth.headline.includes("Ширина")).toBe(true);
    expect(bothNull.available).toBe(false);
    expect(bothNull.headline).toBe(CHART_MACRO_UNAVAILABLE_TEXT);
  });
  it("regex-замок: гайд и недоступная плашка без торговых глаголов", () => {
    const texts = [CHART_MACRO_GUIDE_TEXT, CHART_MACRO_UNAVAILABLE_TEXT];
    for (const ctx of [
      buildChartMacroContext(stressSnapshot(), breadthSnapshot),
      buildChartMacroContext(null, null),
    ]) texts.push(ctx.headline, ...ctx.tags);
    for (const text of texts) {
      expect(text).not.toMatch(
        /покупай|продавай|фиксируй|сокращай|докупи|рекомендуем|советую|держите|покупать|продавать|входить|фиксировать|бери|скидывай/i,
      );
    }
  });
});
