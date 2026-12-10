import { describe, expect, it } from "vitest";
import { buildMacroSummary } from "../sandbox-macro";
import { simulateSandboxPortfolio } from "../sandbox-sim";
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

  it("values GLD-denominated bond coupons and principal by gold RUB trajectory", () => {
    const res = simulateSandboxPortfolio({
      asOfDate: "2026-12-10",
      horizonYears: 4,
      capitalRub: 1_000_000,
      iisOpenYear: 2026,
      reinvestMode: "fdm_curve",
      taxScaleMode: "2026_13_15",
      macro: { ...BASE_MACRO, preset: "hist_10y" },
      rows: [{ secid: "GOLD01", weightPercent: 100, account: "bs" }],
      specs: {
        GOLD01: {
          secid: "GOLD01", isin: null, shortName: "GOLD01", kind: "corp_bond", assetClass: "gold",
          boardId: "TQCB", lotSize: 1, currency: "GLD", fxToRub: 10_000, cleanPriceRub: 10_000,
          accruedIntRub: 0, dirtyLotCostRub: 10_000, faceValueNative: 1, matDate: "2030-12-10",
          offerDate: null, ytmPercent: 5.5, couponsNative: [{ date: "2027-06-01", value: 0.055 }],
          amortizationsNative: [], terPercent: 0, dividendYieldPercent: 0,
          expectedTotalReturnPercent: null, ldvEligible: true, spotGoldArt217Exempt: false,
          iis3BrokerWarningRu: null,
        },
      },
    });
    expect(res.grossFinalRub).toBeGreaterThan(1_700_000);
  });
});
