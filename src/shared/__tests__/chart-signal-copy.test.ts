import { describe, expect, it } from "vitest";
import { calculateEMA, calculateSMA, type Candle } from "../indicators";
import { atrPro, rsiPro, volumePro } from "../indicators-pro";
import { buildSignalReport, type SignalReport } from "../chart-signal-guide";
import { CHART_VERDICT_INTERPRETATIONS, chartVerdictCodeOf } from "../chart-indicator-guide-text";

function series(closes: number[]): Candle[] {
  return closes.map((close, i) => ({
    date: `d${String(i).padStart(3, "0")}`,
    open: close - 0.05, high: close + 0.25, low: close - 0.25, close, volume: 1000,
  }));
}

function report(closes: number[]): SignalReport {
  const candles = series(closes);
  return buildSignalReport({
    candles, ema20: calculateEMA(candles, 20), sma50: calculateSMA(candles, 50), sma200: calculateSMA(candles, 200),
    rsi: rsiPro(candles), atr: atrPro(candles), volume: volumePro(candles), obv: null, rs: [],
  });
}

const RECOMMEND_RE = /покупа|прода|фиксир|сокраща|докупа|рекоменд|совету|держите/i;

describe("chart-signal-copy: вердикты и интерпретации", () => {
  /** Зигзаг-довеска — как в chart-signal-guide.test.ts: цена остаётся у EMA 20 (перегрев не ловим). */
  function zigzag(closes: number[], bars = 40): number[] {
    const out = [...closes];
    let close = closes.at(-1)!;
    for (let i = 0; i < bars; i += 1) {
      close += i % 2 === 0 ? 0.2 : -0.1;
      out.push(close);
    }
    return out;
  }
  const uptrend = report(zigzag(Array.from({ length: 200 }, (_, i) => 50 + i * 0.4)));
  const downtrend = report(Array.from({ length: 220 }, (_, i) => 300 - i * 0.3));
  const warmup = report(Array.from({ length: 10 }, (_, i) => 100 + i));

  it("все 6 кодов имеют непустую интерпретацию без рекомендаций", () => {
    const codes = Object.keys(CHART_VERDICT_INTERPRETATIONS) as Array<keyof typeof CHART_VERDICT_INTERPRETATIONS>;
    expect(codes).toHaveLength(6);
    for (const code of codes) {
      const text = CHART_VERDICT_INTERPRETATIONS[code];
      expect(text.length).toBeGreaterThan(40);
      expect(text).not.toMatch(RECOMMEND_RE);
    }
  });

  it("chartVerdictCodeOf отображает (verdict, verdictText) на стабильный код", () => {
    expect(chartVerdictCodeOf("bearish", "Подтверждённое снижение")).toBe("confirmed_downtrend");
    expect(chartVerdictCodeOf("bullish", "Подтверждённый пробой")).toBe("true_breakout");
    expect(chartVerdictCodeOf("caution", "Перегрев или конфликт сигналов")).toBe("caution_conflict");
    expect(chartVerdictCodeOf("bullish", "Откат в растущем тренде")).toBe("healthy_pullback");
    expect(chartVerdictCodeOf("bullish", "Подтверждённый рост")).toBe("confirmed_uptrend");
    expect(chartVerdictCodeOf("neutral", "Смешанные сигналы / ожидание")).toBe("mixed_neutral");
  });

  it("reports: интерпретация и watchNext непустые на 3 разных состояниях", () => {
    for (const rep of [uptrend, downtrend, warmup]) {
      expect(rep.verdictInterpretation.length).toBeGreaterThan(40);
      expect(rep.watchNext.verdict.length).toBeGreaterThan(20);
      expect(rep.watchNext.insights.length).toBeGreaterThan(20);
      expect(rep.watchNext.axes.length).toBeGreaterThan(20);
      expect([rep.watchNext.verdict, rep.watchNext.insights, rep.watchNext.axes, rep.verdictInterpretation].join(" ")).not.toMatch(RECOMMEND_RE);
    }
  });

  it("регрессионный замок: вердикт и баланс не изменились от добавления copy-полей", () => {
    expect(downtrend.verdict).toBe("bearish");
    expect(downtrend.verdictText).toBe("Подтверждённое снижение");
    expect(uptrend.verdict).toBe("bullish");
    expect(warmup.verdict).toBe("neutral");
    expect(Number.isFinite(downtrend.weightedScorePct)).toBe(true);
    expect(downtrend.watchNext.verdict).toContain("Supertrend");
  });
});
