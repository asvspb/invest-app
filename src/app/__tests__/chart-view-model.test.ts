import { describe, expect, it, vi } from "vitest";
import type { LegendArgs, LegendIndicator } from "../components/chart-view-model";
import { buildLegendIndicators } from "../components/chart-view-model";
import type { IndicatorPoint } from "@shared/indicators";

// chart-theme читает CSS-токены через getComputedStyle — вне DOM подставляем константы.
vi.mock("../components/chart-theme", () => ({
  lowerColor: () => "#lower",
  overlayColorByKey: () => "#overlay",
  regimeColor: () => "#regime",
}));

function argsBase(over: Partial<LegendArgs>): LegendArgs {
  return {
    index: 0,
    overlays: [],
    volume: [],
    showVolume: false,
    rvwap: null,
    showRvwap: false,
    rvwapWindow: 20,
    obvICalc: null,
    showObv: false,
    rsi: [],
    showRsi: false,
    atr: [],
    showAtr: false,
    rsPoints: [],
    showRs: false,
    date: "2026-12-14",
    rsByDate: new Map(),
    stPoint: null,
    showSt: false,
    dcPosPct: null,
    showDc: false,
    bbPoint: null,
    showBb: false,
    mrsPct: null,
    showMrs: false,
    rsiPoint: undefined,
    atrPoint: undefined,
    ksExpectPoint: null,
    showKsExpect: false,
    rsiUptrend: true,
    ...over,
  };
}

const overlayPoints: IndicatorPoint[] = [{ date: "2026-12-14", value: 0.224 }];
const overlay = { key: "ema20", label: "EMA 20", points: overlayPoints, color: "#f00" };

describe("buildLegendIndicators", () => {
  it("L1: rate units switch ATR % → ATR п.п. (robustAtr)", () => {
    const list = buildLegendIndicators(argsBase({
      showAtr: true,
      unit: "п.п.",
      atrPoint: { robustAtr: 0.14, atrPct: null } as LegendArgs["atrPoint"],
    }));
    const atr = list.find((item: LegendIndicator) => item.label === "ATR п.п.");
    expect(atr).toBeDefined();
    expect(atr?.value).toBe(0.14);
    expect(list.some((item) => item.label === "ATR %")).toBe(false);
  });

  it("L2: percent unit also switches to ATR п.п. (rate units per spec §3A)", () => {
    const list = buildLegendIndicators(argsBase({
      showAtr: true,
      unit: "%",
      atrPoint: { robustAtr: 0.14, atrPct: 2.15 } as LegendArgs["atrPoint"],
    }));
    const atr = list.find((item) => item.label === "ATR п.п.");
    expect(atr?.value).toBe(0.14);
    expect(list.some((item) => item.label === "ATR %")).toBe(false);
  });

  it("L3: no unit → legacy ATR %", () => {
    const list = buildLegendIndicators(argsBase({ showAtr: true }));
    expect(list.find((item) => item.label === "ATR %")).toBeDefined();
  });

  it("L4: price overlays get precision, dimensionless indicators do not", () => {
    const list = buildLegendIndicators(argsBase({
      overlays: [overlay],
      unit: "г",
      pricePrecision: 3,
      showAtr: true,
      atrPoint: { robustAtr: 1, atrPct: 2.15 } as LegendArgs["atrPoint"],
    }));
    const ema = list.find((item) => item.label === "EMA 20");
    expect(ema?.precision).toBe(3);
    const atr = list.find((item) => item.label === "ATR %");
    expect(atr?.precision).toBeUndefined();
  });
});
