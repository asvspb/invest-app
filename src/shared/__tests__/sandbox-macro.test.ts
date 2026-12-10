import { describe, expect, it } from "vitest";
import { buildMacroSummary } from "../sandbox-macro";
import type { SandboxMacroConfig } from "../sandbox-types";

const BASE_MACRO: SandboxMacroConfig = {
  preset: "hist_10y",
  spotUsdRub: 80,
  spotGoldRubPerGram: 10_000,
  spotKeyRatePercent: 14,
  terminalKeyRatePercent: 8,
  rateHalfLifeYears: 2,
  inflationRubPercent: 4.4,
};

describe("sandbox-macro", () => {
  it("computes exact 10Y CBR FX & Gold CAGR and implied levels at H=5", () => {
    const summary = buildMacroSummary({ ...BASE_MACRO, preset: "hist_10y" }, 5);
    expect(summary.fxCagrPercent).toBeCloseTo(2.52, 2);
    expect(summary.xauUsdCagrPercent).toBeCloseTo(12.31, 2);
    expect(summary.goldRubCagrPercent).toBeCloseTo(15.1402, 3);
    expect(summary.endUsdRub).toBeCloseTo(90.6, 1);
    expect(summary.endGoldRubPerGram).toBeCloseTo(20236.49, 0);
    expect(summary.endXauUsdPerOz).toBeCloseTo(6947.22, 0);
  });

  it("supports hist_15y, hist_20y, ppp_parity and clamps custom CAGRs to [-20, 40]", () => {
    const m15 = buildMacroSummary({ ...BASE_MACRO, preset: "hist_15y" }, 4);
    expect(m15.goldRubCagrPercent).toBeCloseTo(13.0367, 3);
    const m20 = buildMacroSummary({ ...BASE_MACRO, preset: "hist_20y" }, 4);
    expect(m20.goldRubCagrPercent).toBeCloseTo(16.2691, 3);
    const ppp = buildMacroSummary({ ...BASE_MACRO, preset: "ppp_parity" }, 4);
    expect(ppp.goldRubCagrPercent).toBeCloseTo(5.8629, 3);

    const custom = buildMacroSummary(
      { ...BASE_MACRO, preset: "custom", customFxCagrPercent: 99, customXauUsdCagrPercent: -50 },
      1,
    );
    expect(custom.fxCagrPercent).toBe(40);
    expect(custom.xauUsdCagrPercent).toBe(-20);
    expect(custom.goldRubCagrPercent).toBeCloseTo(12.0, 4);
  });
});
