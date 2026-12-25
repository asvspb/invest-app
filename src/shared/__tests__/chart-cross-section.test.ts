import { describe, expect, it } from "vitest";
import {
  CROSS_SECTION_MODES, runCrossSection, summarizeCrossSection,
  type CrossSectionRow,
} from "../chart-cross-section";
import type { Candle } from "../indicators";
import type { RuoniaPoint } from "../ruonia-curve";
import type { DividendRecord } from "../chart-total-return";

const dates = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => new Date(Date.UTC(2021, 0, 1) + i * 86_400_000).toISOString().slice(0, 10));

function mkSeries(n: number, jumpAt: number | null = null): Candle[] {
  const ds = dates(n);
  return ds.map((date, i) => {
    const close = 100 + i * 0.05 + Math.sin(i / 9) * 1.5;
    const jump = jumpAt !== null && i === jumpAt ? 5 : 1;
    return { date, open: close * jump - 0.2, high: close * jump + 0.6, low: close * jump - 0.6, close: close * jump, volume: 1000 };
  });
}

function mkRow(secid: string, over: Partial<CrossSectionRow>): CrossSectionRow {
  return {
    secid, ticker: `${secid}.TQBR`, sector: "Финансы", bars: 1200, firstDate: "2021-01-01", lastDate: "2025-01-01",
    trades: 10, netPct: 0, cagrPct: 0, buyHoldPct: 0, exposureMatchedPct: 0, sharpe: 0, sortino: 0,
    maxDrawdownPct: -10, buyHoldMaxDrawdownPct: -20, calmarRatio: 0, exposurePct: 20,
    oosNetPct: 0, oosTrades: 10, ruoniaCoveragePct: 100, skippedByMacroCount: 0,
    totalReturnApplied: 0, splitAdjustCount: 0, ...over,
  };
}

describe("C3: summarizeCrossSection — медиана, IQR, hit-rates", () => {
  const rows = [
    mkRow("SBER", { netPct: 10, buyHoldPct: 5, exposureMatchedPct: 4, sharpe: 0.5, maxDrawdownPct: -10, buyHoldMaxDrawdownPct: -20, oosNetPct: -1, oosTrades: 10 }),
    mkRow("VTBR", { netPct: 20, buyHoldPct: 25, exposureMatchedPct: 19, sharpe: 0.1, maxDrawdownPct: -20, buyHoldMaxDrawdownPct: -40, oosNetPct: 5, oosTrades: 10 }),
    mkRow("BSPB", { netPct: 30, buyHoldPct: 20, exposureMatchedPct: 29, sharpe: 0.4, maxDrawdownPct: -30, buyHoldMaxDrawdownPct: -60, oosNetPct: 0, oosTrades: 9 }),
    mkRow("MOEX", { netPct: 40, buyHoldPct: 60, exposureMatchedPct: 39, sharpe: 0.2, maxDrawdownPct: -40, buyHoldMaxDrawdownPct: -80, oosNetPct: 3, oosTrades: 12 }),
    mkRow("LKOH", { netPct: 50, buyHoldPct: 40, exposureMatchedPct: 49, sharpe: 0.6, maxDrawdownPct: -50, buyHoldMaxDrawdownPct: -100, oosNetPct: 7, oosTrades: 15 }),
  ];
  const s = summarizeCrossSection(rows);

  it("медиана и Q25/Q75 по Net % (линейная интерполяция)", () => {
    expect(s.count).toBe(5);
    expect(s.stats.netPct).toEqual({ median: 30, q25: 20, q75: 40 });
    expect(s.stats.sharpe).toEqual({ median: 0.4, q25: 0.2, q75: 0.5 });
  });

  it("5 hit-rates: 60 % beat B&H, 100 % beat Exp-Match, 100 % Sharpe>0, 100 % DD<0.6, 75 % OOS (n=4)", () => {
    expect(s.hitRates.beatBuyHoldPct).toBeCloseTo(60, 6);
    expect(s.hitRates.beatExposureMatchedPct).toBe(100);
    expect(s.hitRates.sharpePositivePct).toBe(100);
    expect(s.hitRates.ddUnder60Pct).toBe(100);
    expect(s.hitRates.oosEligible).toBe(4);
    expect(s.hitRates.oosPositivePct).toBe(75);
  });

  it("вердикт: Сильная альфа (median Sharpe > 0.3 и hit Exp-Match ≥ 60 %)", () => {
    expect(s.verdict).toBe("strong_alpha");
  });

  it("Риск-редуктор и Нет преимущества по порогам §9", () => {
    const reducer = summarizeCrossSection(rows.map((r) => ({ ...r, sharpe: 0.2, netPct: 1, exposureMatchedPct: 10 })));
    expect(reducer.verdict).toBe("risk_reducer");
    const none = summarizeCrossSection(rows.map((r) => ({ ...r, sharpe: -0.1, maxDrawdownPct: -90 })));
    expect(none.verdict).toBe("no_edge");
  });
});

describe("C3: runCrossSection — включение, исключение, 2 режима", () => {
  const ruonia: RuoniaPoint[] = dates(1600).map((date) => ({ date, ratePct: 16 }));

  it("короткий ряд и несклеенный сплит уходят в excluded с причиной, не искажая медианы", () => {
    const candles = new Map<string, Candle[]>([
      ["SBER.TQBR", mkSeries(1100)],
      ["LKOH.TQBR", mkSeries(500)],
      ["GMKN.TQBR", mkSeries(1100, 600)],
    ]);
    const res = runCrossSection(candles, new Map(), ruonia, CROSS_SECTION_MODES[0]!.options);
    expect(res.included.map((r) => r.secid)).toEqual(["SBER"]);
    expect(res.excluded).toHaveLength(24);
    const byTicker = new Map(res.excluded.map((e) => [e.ticker, e.reason]));
    expect(byTicker.get("LKOH.TQBR")).toContain("< 1000 баров (500)");
    expect(byTicker.get("GMKN.TQBR")).toContain("unadjustedSplitWarning");
    expect(byTicker.get("AFLT.TQBR")).toContain("нет данных");
    expect(res.included[0]!.bars).toBe(1100);
    expect(res.included[0]!.netPct).not.toBeNull();
  });

  it("два режима детерминированно различаются на дивидендном ряде", () => {
    const series = mkSeries(1100);
    const dividends = new Map<string, DividendRecord[]>([
      ["SBER", [{ registryCloseDate: series[700]!.date, value: 20, currency: "RUB" }]],
    ]);
    const candles = new Map<string, Candle[]>([["SBER.TQBR", series]]);
    const net = runCrossSection(candles, dividends, ruonia, CROSS_SECTION_MODES[0]!.options);
    const gross = runCrossSection(candles, dividends, ruonia, CROSS_SECTION_MODES[1]!.options);
    const net2 = runCrossSection(candles, dividends, ruonia, CROSS_SECTION_MODES[0]!.options);
    expect(net.included[0]!.totalReturnApplied).toBe(1);
    expect(gross.included[0]!.totalReturnApplied).toBe(1);
    expect(net.included[0]!.netPct).not.toBeCloseTo(gross.included[0]!.netPct ?? 0, 4);
    expect(net.included[0]!.netPct).toBe(net2.included[0]!.netPct);
    expect(gross.included[0]!.netPct).toBe(
      runCrossSection(candles, dividends, ruonia, CROSS_SECTION_MODES[1]!.options).included[0]!.netPct,
    );
  });
});
