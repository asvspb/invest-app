import { describe, expect, it } from "vitest";
import { calculateEMA, calculateSMA, type Candle, type IndicatorPoint } from "../indicators";
import { atrPro, rsiPro, volumePro } from "../indicators-pro";
import { calculateObvICalc } from "../obv-icalc";
import { buildSignalReport, evaluateAxisStates, isFlatMarket } from "../chart-signal-guide";
import { evaluateConfluence, type ConfluenceContext } from "../chart-confluence";
import { isExtremeOverheat, overallVerdict } from "../chart-confluence";
import { weightedScorePct } from "../chart-signal-guide";
import { AXIS_WEIGHTS } from "../chart-signal-guide";

function series(closes: number[], range = 1, volume = 1000): Candle[] {
  return closes.map((close, i) => ({
    date: `d${String(i).padStart(3, "0")}`,
    open: close - range / 4, high: close + range / 2, low: close - range / 2, close, volume,
  }));
}

/** Зигзаг-довеска: чередование +0.2/−0.1 держит RSI ~55–75 и distAtr ≤ 1. */
function zigzagPullback(base: Candle[], bars = 40): Candle[] {
  const out = [...base];
  let close = base.at(-1)!.close;
  for (let i = 0; i < bars; i += 1) {
    close += i % 2 === 0 ? 0.2 : -0.1;
    out.push({ date: `p${i}`, open: close - 0.05, high: close + 0.25, low: close - 0.25, close, volume: 1000 });
  }
  return out;
}

function baseCtx(over: Partial<ConfluenceContext>): ConfluenceContext {
  return {
    axes: [], close: 100, ema: 99, sma200v: 90, rsi: 60, rsiSlope: 1, rsi20Ago: 58, close20Ago: 95,
    maxHigh20: 105, minLow20: 90, distAtr: 0.5, volRank: 40, isFlat: false,
    hasVolume: true, volumeTone: "bullish", flowZScore: 0.8, rvol: 1.2, volumeIncomplete: false,
    supertrend: null, donchian: null, bb: null, mansfieldPct: null, ...over,
  };
}

describe("evaluateConfluence — 7 правил", () => {
  it("confirmed_uptrend: тренд+импульс+объём согласованы", () => {
    const axes = [{ id: "trend", tone: "bullish" }, { id: "volume", tone: "bullish" }] as ConfluenceContext["axes"];
    expect(evaluateConfluence(baseCtx({ axes, rsi: 60 })).map((i) => i.id)).toContain("confirmed_uptrend");
  });
  it("healthy_pullback: откат к EMA20, RSI 40–54, деньги не уходят", () => {
    const ctx = baseCtx({ sma200v: 90, close: 98, ema: 99, distAtr: -0.3, rsi: 45, flowZScore: 0 });
    expect(evaluateConfluence(ctx).map((i) => i.id)).toContain("healthy_pullback");
  });
  it("overheated_chase: distAtr > 2 в бычьем тренде", () => {
    const axes = [{ id: "trend", tone: "bullish" }] as ConfluenceContext["axes"];
    expect(evaluateConfluence(baseCtx({ axes, distAtr: 2.5 })).map((i) => i.id)).toContain("overheated_chase");
  });
  it("weak_rally_conflict: цена у максимумов, объём медвежий", () => {
    const ctx = baseCtx({ close: 104, ema: 99, maxHigh20: 105, volumeTone: "bearish" });
    expect(evaluateConfluence(ctx).map((i) => i.id)).toContain("weak_rally_conflict");
  });
  it("hidden_accumulation: цена у минимумов, объём бычий", () => {
    const ctx = baseCtx({ close: 91, ema: 99, minLow20: 90, volumeTone: "bullish" });
    expect(evaluateConfluence(ctx).map((i) => i.id)).toContain("hidden_accumulation");
  });
  it("falling_knife_conflict: RSI<=30 + медвежий тренд без притока", () => {
    const axes = [{ id: "trend", tone: "bearish" }, { id: "volume", tone: "bearish" }] as ConfluenceContext["axes"];
    expect(evaluateConfluence(baseCtx({ axes, rsi: 25, volumeTone: "bearish" })).map((i) => i.id)).toContain("falling_knife_conflict");
  });
  it("choppy_flat: сплетение средних + нейтральный RSI", () => {
    expect(evaluateConfluence(baseCtx({ isFlat: true, rsi: 50, volRank: 30 })).map((i) => i.id)).toContain("choppy_flat");
  });
  it("не более 3 карточек", () => {
    const axes = [{ id: "trend", tone: "bullish" }, { id: "volume", tone: "bullish" }] as ConfluenceContext["axes"];
    const ctx = baseCtx({ axes, distAtr: 3, close: 104, maxHigh20: 105 });
    expect(evaluateConfluence(ctx).length).toBeLessThanOrEqual(3);
  });
});

describe("Правила Этапа 2 (10 правил)", () => {
  it("true_breakout: bullBreak + ST-ап + RVOL ≥ 1.3; без объёма тоже работает", () => {
    const ctx = baseCtx({
      supertrend: { value: 95, dir: 1 }, donchian: { bullBreak: true, posPct: 100 }, rvol: 1.5,
    });
    expect(evaluateConfluence(ctx).map((i) => i.id)).toContain("true_breakout");
    expect(evaluateConfluence(baseCtx({
      supertrend: { value: 95, dir: 1 }, donchian: { bullBreak: true, posPct: 100 }, rvol: 1.0,
    })).map((i) => i.id)).not.toContain("true_breakout");
    expect(evaluateConfluence(baseCtx({
      supertrend: { value: 95, dir: 1 }, donchian: { bullBreak: true, posPct: 100 }, hasVolume: false, rvol: null,
    })).map((i) => i.id)).toContain("true_breakout");
  });
  it("squeeze_setup: сжатие + ранг ≤ 25", () => {
    const ctx = baseCtx({ bb: { isSqueeze: true, bwRank: 15 } });
    expect(evaluateConfluence(ctx).map((i) => i.id)).toContain("squeeze_setup");
    expect(evaluateConfluence(baseCtx({ bb: { isSqueeze: true, bwRank: 60 } })).map((i) => i.id)).not.toContain("squeeze_setup");
  });
  it("rs_leadership: лидер → confirm, отстающий рост → warning", () => {
    const axes = [{ id: "trend", tone: "bullish" }] as ConfluenceContext["axes"];
    const leader = evaluateConfluence(baseCtx({ axes, mansfieldPct: 3.5 }));
    expect(leader.some((i) => i.id === "rs_leadership" && i.kind === "confirm")).toBe(true);
    const laggard = evaluateConfluence(baseCtx({ axes, mansfieldPct: -4.0 }));
    expect(laggard.some((i) => i.id === "rs_leadership" && i.kind === "warning")).toBe(true);
  });
});

describe("Роль объёма — мягкий фильтр ~10% (Этап калибровки)", () => {
  const withAxes = (over: Record<string, string>): ConfluenceContext["axes"] =>
    Object.entries(over).map(([id, tone]) => ({
      id, toggleId: id, weightPct: id === "volume" ? 10 : id === "trend" ? 40 : id === "momentum" ? 20 : 15,
      role: id === "volume" ? "filter" : "primary", tone: tone as never, title: "", detail: "",
    })) as never;

  it("AXIS_WEIGHTS: направленная сумма 85, volatility = 0 (modifier), volume = 10 (filter)", () => {
    const sum = Object.values(AXIS_WEIGHTS).reduce((a, b) => a + b, 0);
    expect(sum).toBe(85);
    expect(AXIS_WEIGHTS.volume).toBe(10);
    expect(AXIS_WEIGHTS.volatility).toBe(0);
  });
  it("confirmed_uptrend проходит при нейтральном объёме, блокируется при оттоке", () => {
    const axes = withAxes({ trend: "bullish", volume: "neutral" });
    expect(evaluateConfluence(baseCtx({ axes, rsi: 60, flowZScore: 0, volumeTone: "neutral" })).map((i) => i.id)).toContain("confirmed_uptrend");
    const bear = withAxes({ trend: "bullish", volume: "bearish" });
    expect(evaluateConfluence(baseCtx({ axes: bear, rsi: 60, flowZScore: -0.8, volumeTone: "bearish" })).map((i) => i.id)).not.toContain("confirmed_uptrend");
  });
  it("hidden_accumulation не срабатывает от одного OBV при rsiSlope <= 0", () => {
    const axes = withAxes({ trend: "bearish", volume: "bullish" });
    const ctx = baseCtx({ axes, close: 91, ema: 99, minLow20: 90, volumeTone: "bullish", rsiSlope: -1 });
    expect(evaluateConfluence(ctx).map((i) => i.id)).not.toContain("hidden_accumulation");
  });
  it("hidden_accumulation срабатывает при связке OBV + rsiSlope > 0", () => {
    const axes = withAxes({ trend: "bearish", volume: "bullish" });
    const ctx = baseCtx({ axes, close: 91, ema: 99, minLow20: 90, volumeTone: "bullish", rsiSlope: 0.5 });
    expect(evaluateConfluence(ctx).map((i) => i.id)).toContain("hidden_accumulation");
  });
  it("медвежий вердикт сохраняется при единственном бычьем объёме", () => {
    const axes = withAxes({
      trend: "bearish", momentum: "bearish", volatility: "bearish", volume: "bullish", rs: "bearish",
    });
    const verdict = overallVerdict(axes, []);
    expect(verdict.verdict).toBe("bearish");
  });
  it("weightedScorePct: ренормализация при недоступной оси объёма", () => {
    const axes = withAxes({ trend: "bullish", volume: "unavailable" });
    expect(weightedScorePct(axes)).toBeGreaterThan(0);
    expect(Number.isNaN(weightedScorePct(axes))).toBe(false);
  });
});

describe("Cardwell-режимы RSI (momentum axis)", () => {
  const trend = (start: number, end: number, n = 220): Candle[] =>
    series(Array.from({ length: n }, (_, i) => start + ((end - start) * i) / (n - 1), ), 1);
  function axesFor(candles: Candle[]) {
    return evaluateAxisStates({
      candles, ema20: calculateEMA(candles, 20), sma50: calculateSMA(candles, 50), sma200: calculateSMA(candles, 200),
      rsi: rsiPro(candles), atr: atrPro(candles), volume: volumePro(candles), obv: calculateObvICalc(candles), rs: [],
    });
  }
  it("RSI 60 в бычьем тренде → bullish; в медвежьем → не bullish", () => {
    // Рост + финальный лёгкий откат (RSI в зоне 55–75, не перекупленность).
    const bull = axesFor(zigzagPullback(trend(50, 120, 200)));
    expect(bull.find((a) => a.id === "momentum")!.tone).toBe("bullish");
    const bear = axesFor([...trend(50, 120, 150), ...trend(120, 60, 70)]);
    expect(bear.find((a) => a.id === "momentum")!.tone).not.toBe("bullish");
  });
});

describe("ATR-детектор боковика", () => {
  const emaOf = (values: number[]): IndicatorPoint[] =>
    values.map((v, i) => ({ date: `d${i}`, value: v }));
  it("спокойный RGBI-подобный ряд (0.4 %/день) → flat", () => {
    const ema = emaOf(Array.from({ length: 60 }, (_, i) => 100 + i * 0.03));
    expect(isFlatMarket(ema, emaOf(Array.from({ length: 60 }, (_, i) => 100 + i * 0.03 + 0.1)), 0.4, 59)).toBe(true);
  });
  it("волатильный BTC-подобный ряд (4 %/день тренд) → не flat", () => {
    const ema = emaOf(Array.from({ length: 60 }, (_, i) => 100 + i * 1.5));
    expect(isFlatMarket(ema, emaOf(Array.from({ length: 60 }, (_, i) => 100 + i * 1.5 - 2)), 4, 59)).toBe(false);
  });
});

describe("SignalReport — устойчивость", () => {
  function report(candles: Candle[], withVolume: boolean) {
    return buildSignalReport({
      candles, ema20: calculateEMA(candles, 20), sma50: calculateSMA(candles, 50), sma200: calculateSMA(candles, 200),
      rsi: rsiPro(candles), atr: atrPro(candles), volume: volumePro(candles),
      obv: withVolume ? calculateObvICalc(candles) : null, rs: [],
    });
  }
  it("тикер без объёма: ось volume unavailable, отчёт без NaN", () => {
    const candles = series(Array.from({ length: 220 }, (_, i) => 100 + i * 0.2));
    const rep = report(candles, false);
    expect(rep.axes.find((a) => a.id === "volume")!.tone).toBe("unavailable");
    for (const axis of rep.axes) expect([axis.title, axis.detail].join(" ")).not.toMatch(/NaN/);
    expect(rep.availableAxes).toBe(3); // 5 осей − объём − RS (нет пары)
  });
  it("короткий ряд (10 баров): тренд unavailable, вердикт neutral", () => {
    const rep = report(series(Array.from({ length: 10 }, (_, i) => 100 + i)), true);
    expect(rep.axes.find((a) => a.id === "trend")!.tone).toBe("unavailable");
    expect(rep.verdict).toBe("neutral");
  });
  it("рост с зигзаг-довеской: вердикт bullish и без NaN", () => {
    const rep = report(zigzagPullback(series(Array.from({ length: 200 }, (_, i) => 50 + i * 0.4))), false);
    expect(rep.verdict).toBe("bullish");
    for (const axis of rep.axes) expect([axis.title, axis.detail].join(" ")).not.toMatch(/NaN/);
  });
});

describe("Ремедиация 5-Axis A2 (fix A01–A08, F9–F13)", () => {
  const mkAxes = (over: Record<string, string>): never =>
    Object.entries(over).map(([id, tone]) => ({
      id, toggleId: id, weightPct: AXIS_WEIGHTS[id as keyof typeof AXIS_WEIGHTS],
      role: id === "volume" ? "filter" : id === "volatility" ? "modifier" : "primary",
      tone: tone as never, title: "", detail: "",
    })) as never;

  it("A.3.4: 4 направленные bullish + volatility caution → 100; 3 neutral + volume bullish → 12; caution в знаменателе (40/85 → 47)", () => {
    expect(weightedScorePct(mkAxes({ trend: "bullish", momentum: "bullish", rs: "bullish", volume: "bullish", volatility: "caution" }))).toBe(100);
    expect(weightedScorePct(mkAxes({ trend: "neutral", momentum: "neutral", rs: "neutral", volume: "bullish" }))).toBe(12);
    expect(weightedScorePct(mkAxes({ trend: "bullish", momentum: "caution", rs: "neutral", volume: "neutral" }))).toBe(47);
  });

  /** Ось RS на изолированных входах: 25 баров (тренд доступен), RS-ряд и Mansfield заданы. */
  function rsAxisTone(rsValues: number[], mansfieldPct: number | null): string | undefined {
    const candles = series(Array.from({ length: 25 }, (_, i) => 100 + (i % 2)));
    const axes = evaluateAxisStates({
      candles, ema20: calculateEMA(candles, 20), sma50: calculateSMA(candles, 50), sma200: calculateSMA(candles, 200),
      rsi: [], atr: [], volume: [], obv: null,
      rs: rsValues.map((v, i) => ({ date: `r${i}`, value: v })),
      mansfieldRs: mansfieldPct === null ? [] : [{ date: "r20", ratio: 1, ratioSma: 1, mansfieldPct }],
    });
    return axes.find((a) => a.id === "rs")!.tone;
  }
  const rsUp = (pct: number): number[] => [...Array(20).fill(100), 100 * (1 + pct / 100)];
  it("A.3.5: mansfield −5, rsDelta +3 → neutral (восстановление отставшего)", () => {
    expect(rsAxisTone(rsUp(3), -5)).toBe("neutral");
  });
  it("A.3.5: mansfield +4, rsDelta +2 → bullish (устойчивое лидерство)", () => {
    expect(rsAxisTone(rsUp(2), 4)).toBe("bullish");
  });
  it("A.3.5: mansfield +4 при rsDelta ≤ 0 → neutral (лидерство ослабевает)", () => {
    expect(rsAxisTone(rsUp(-1), 4)).toBe("neutral");
  });
  it("A.3.5: фолбэк без mansfield: rsDelta −3 → bearish", () => {
    expect(rsAxisTone(rsUp(-3), null)).toBe("bearish");
  });

  /** Ось импульса с заданным RSI в выбранном режиме рынка. */
  function momentumTone(rsiValue: number, mode: "bull" | "bear" | "neutral"): string | undefined {
    const candles = series(Array.from({ length: 25 }, (_, i) => 100 + (i % 2)));
    const emaVals = mode === "bull" ? 100 : mode === "bear" ? 80 : 90;
    const sma50Vals = mode === "bear" ? 90 : 90;
    const sma200 = mode === "neutral" ? [] : calculateSMA(series(Array.from({ length: 25 }, () => (mode === "bull" ? 90 : 120))), 200);
    const axes = evaluateAxisStates({
      candles, ema20: candles.map((c) => ({ date: c.date, value: emaVals })), sma50: candles.map((c) => ({ date: c.date, value: sma50Vals })),
      sma200, rsi: [{ date: "r", value: rsiValue, signal: rsiValue, slope: 0 }], atr: [], volume: [], obv: null, rs: [],
    });
    return axes.find((a) => a.id === "momentum")!.tone;
  }
  it("A.3.6: границы RSI бычьего режима: 75→caution, 55→bullish, 40→neutral, 39.9→bearish", () => {
    expect(momentumTone(75, "bull")).toBe("caution");
    expect(momentumTone(74.9, "bull")).toBe("bullish");
    expect(momentumTone(55, "bull")).toBe("bullish");
    expect(momentumTone(54.9, "bull")).toBe("neutral");
    expect(momentumTone(40, "bull")).toBe("neutral");
    expect(momentumTone(39.9, "bull")).toBe("bearish");
  });
  it("A.3.6: границы медвежьего режима: 58→caution, 57.9→bearish, 30→caution, 30.1→bearish", () => {
    expect(momentumTone(58, "bear")).toBe("caution");
    expect(momentumTone(57.9, "bear")).toBe("bearish");
    expect(momentumTone(30, "bear")).toBe("caution");
    expect(momentumTone(30.1, "bear")).toBe("bearish");
  });
  it("A.3.6: нейтральный режим: 70→caution, 60→neutral, 60.1→bullish, 40→neutral, 39.9→bearish, 30→caution", () => {
    expect(momentumTone(70, "neutral")).toBe("caution");
    expect(momentumTone(69.9, "neutral")).toBe("bullish");
    expect(momentumTone(60, "neutral")).toBe("neutral");
    expect(momentumTone(40, "neutral")).toBe("neutral");
    expect(momentumTone(39.9, "neutral")).toBe("bearish");
    expect(momentumTone(30.1, "neutral")).toBe("bearish");
    expect(momentumTone(30, "neutral")).toBe("caution");
  });

  it("A.3.7: healthy_pullback — distAtr −2.5 → false; isFlat → false; −0.5 + ST вверх → true", () => {
    expect(evaluateConfluence(baseCtx({ close: 98, distAtr: -2.5, rsi: 45 })).map((i) => i.id)).not.toContain("healthy_pullback");
    expect(evaluateConfluence(baseCtx({ close: 98, distAtr: -0.5, rsi: 45, isFlat: true })).map((i) => i.id)).not.toContain("healthy_pullback");
    expect(evaluateConfluence(baseCtx({
      close: 98, distAtr: -0.5, rsi: 45, supertrend: { value: 95, dir: 1 },
    })).map((i) => i.id)).toContain("healthy_pullback");
  });

  it("A.3.8: true_breakout + distAtr 2.2 → bullish; distAtr 3.5 → caution", () => {
    const axes = mkAxes({ trend: "bullish" });
    const mkCtx = (dist: number) => baseCtx({
      axes, supertrend: { value: 95, dir: 1 }, donchian: { bullBreak: true, posPct: 100 }, rvol: 1.5, distAtr: dist,
    });
    const ok = evaluateConfluence(mkCtx(2.2));
    expect(ok.map((i) => i.id)).toContain("true_breakout");
    expect(overallVerdict(axes, ok, isExtremeOverheat(mkCtx(2.2))).verdict).toBe("bullish");
    const hot = evaluateConfluence(mkCtx(3.5));
    expect(overallVerdict(axes, hot, isExtremeOverheat(mkCtx(3.5))).verdict).toBe("caution");
  });
});

describe("evaluateConfluence: неполный бар не штрафуется weak_rally_conflict", () => {
  it("rvol 0.4 + rsiSlope < 0 у максимума: конфликт есть на закрытом баре и подавлен на неполном", () => {
    const closed = baseCtx({ close: 104, maxHigh20: 105, ema: 99, rvol: 0.4, rsiSlope: -1, volumeIncomplete: false });
    expect(evaluateConfluence(closed).map((i) => i.id)).toContain("weak_rally_conflict");
    const incomplete = baseCtx({ close: 104, maxHigh20: 105, ema: 99, rvol: 0.4, rsiSlope: -1, volumeIncomplete: true });
    expect(evaluateConfluence(incomplete).map((i) => i.id)).not.toContain("weak_rally_conflict");
  });
});
