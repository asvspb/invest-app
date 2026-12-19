import { describe, expect, it } from "vitest";
import { priceBondByYield } from "../bond-xirr";
import { buildKeyRateSummary, resolveSandboxKeyRateCurve, type KeyRateCurve } from "../key-rate-curve";
import { forwardRateAt } from "../portfolio-bond-mu";
import { addDaysIso } from "../sandbox-instrument-flows";
import { priceLongBondAtEnd } from "../sandbox-bond-exit";
import { floaterCouponsForSpec } from "../sandbox-floater-flows";
import { simulateSandboxPortfolio } from "../sandbox-sim";
import type { SandboxMacroConfig, SandboxSecuritySpec, SandboxSimInput } from "../sandbox-types";

const AS_OF = "2026-12-18";
const HORIZON = 5;
const CAPITAL = 1_000_000;
const END = addDaysIso(AS_OF, HORIZON * 365);

const LEGACY_MACRO: SandboxMacroConfig = {
  preset: "hist_10y",
  spotUsdRub: 80,
  spotGoldRubPerGram: 10_000,
  spotKeyRatePercent: 14,
  terminalKeyRatePercent: 8,
  rateHalfLifeYears: 2,
  inflationRubPercent: 4.4,
};

const POINTS_A: KeyRateCurve = {
  kind: "points",
  spotPercent: 14,
  points: [
    { months: 12, ratePercent: 12 },
    { months: 24, ratePercent: 10 },
    { months: 36, ratePercent: 8 },
  ],
};

const CURVE_A_MACRO: SandboxMacroConfig = {
  ...LEGACY_MACRO,
  terminalKeyRatePercent: 8,
  keyRatePoints: POINTS_A.kind === "points" ? POINTS_A.points : [],
};

const FLAT_14_MACRO: SandboxMacroConfig = {
  ...LEGACY_MACRO,
  terminalKeyRatePercent: 14,
  keyRatePoints: [
    { months: 12, ratePercent: 14 },
    { months: 24, ratePercent: 14 },
    { months: 36, ratePercent: 14 },
  ],
};

function floaterSpec(): SandboxSecuritySpec {
  return {
    secid: "SU29032RMFS8", isin: null, shortName: "ОФЗ 29032", kind: "ofz", assetClass: "ofz_pd_ladder",
    boardId: "TQOB", lotSize: 1, currency: "RUB", fxToRub: 1, cleanPriceRub: 1000,
    accruedIntRub: 0, dirtyLotCostRub: 1000, faceValueNative: 1000, matDate: "2043-12-09",
    offerDate: null, ytmPercent: null, couponsNative: [], amortizationsNative: [],
    couponModel: "floating", couponPeriodDays: 91, nextCouponDate: null,
    terPercent: 0, dividendYieldPercent: 0, expectedTotalReturnPercent: null,
    ldvEligible: true, spotGoldArt217Exempt: false, iis3BrokerWarningRu: null,
  };
}

function longOfzSpec(): SandboxSecuritySpec {
  return {
    secid: "SU26242RMFS6", isin: null, shortName: "ОФЗ 26242", kind: "ofz", assetClass: "ofz_pd_ladder",
    boardId: "TQOB", lotSize: 1, currency: "RUB", fxToRub: 1, cleanPriceRub: 1000,
    accruedIntRub: 0, dirtyLotCostRub: 1000, faceValueNative: 1000, matDate: "2035-12-18",
    offerDate: null, ytmPercent: 14,
    couponsNative: [2027, 2028, 2029, 2030, 2031, 2032, 2033, 2034, 2035].map((y) => ({
      date: `${y}-12-18`, value: 70,
    })),
    amortizationsNative: [], terPercent: 0, dividendYieldPercent: 0,
    expectedTotalReturnPercent: null, ldvEligible: true, spotGoldArt217Exempt: false, iis3BrokerWarningRu: null,
  };
}

function simInput(spec: SandboxSecuritySpec, macro: SandboxMacroConfig, horizon: number): SandboxSimInput {
  return {
    asOfDate: AS_OF, horizonYears: horizon, capitalRub: CAPITAL, iisOpenYear: 2026,
    reinvestMode: "none", taxScaleMode: "2026_13_15", macro,
    rows: [{ secid: spec.secid, weightPercent: 100, account: "iis3" }],
    specs: { [spec.secid]: spec },
  };
}

describe("sandbox-key-rate: T8 обратная совместимость и реакция на точки", () => {
  it("без keyRatePoints конфиг маршрутизируется в exp и совпадает с forwardRateAt до 1e-9", () => {
    const curve = resolveSandboxKeyRateCurve(LEGACY_MACRO);
    expect(curve).toEqual({
      kind: "exp", spotPercent: 14, terminalPercent: 8, halfLifeYears: 2,
    });
    const summary = buildKeyRateSummary(curve, HORIZON);
    expect(summary.endPercent).toBeCloseTo(forwardRateAt(0.14, 0.08, 2, HORIZON) * 100, 9);

    const spec = longOfzSpec();
    const actual = priceLongBondAtEnd(spec, 1000, END, HORIZON, LEGACY_MACRO);
    const shiftPct = (forwardRateAt(0.14, 0.08, 2, HORIZON) - 0.14) * 100;
    const exitYtm = Math.max(0.5, 14 + shiftPct);
    const expected = priceBondByYield(
      spec.couponsNative.filter((c) => c.date > END).map((c) => ({ date: c.date, valueRub: c.value })),
      1000, END, exitYtm, spec.matDate ?? "",
    );
    expect(Math.abs(actual - expected)).toBeLessThan(1e-9);

    const legacySim = simulateSandboxPortfolio(simInput(spec, LEGACY_MACRO, HORIZON));
    const explicitLegacy = simulateSandboxPortfolio(simInput(spec, { ...LEGACY_MACRO, keyRatePoints: undefined }, HORIZON));
    expect(legacySim.rows[0]!.terminalProceedsGrossRub).toBe(explicitLegacy.rows[0]!.terminalProceedsGrossRub);
  });

  it("с Кривой A цена выхода ОФЗ-ПД растёт, а купоны ОФЗ-ПК снижаются против плоской 14%", () => {
    const ofz = longOfzSpec();
    const ofzCurveA = simulateSandboxPortfolio(simInput(ofz, CURVE_A_MACRO, HORIZON));
    const ofzFlat = simulateSandboxPortfolio(simInput(ofz, FLAT_14_MACRO, HORIZON));
    expect(ofzCurveA.rows[0]!.terminalProceedsGrossRub).toBeGreaterThan(ofzFlat.rows[0]!.terminalProceedsGrossRub);

    const floater = floaterSpec();
    const floatCurveA = simulateSandboxPortfolio(simInput(floater, CURVE_A_MACRO, HORIZON));
    const floatFlat = simulateSandboxPortfolio(simInput(floater, FLAT_14_MACRO, HORIZON));
    expect(floatCurveA.rows[0]!.couponsAndDivsGrossRub).toBeLessThan(floatFlat.rows[0]!.couponsAndDivsGrossRub);
  });

  it("resolveSandboxKeyRateCurve выбирает points при наличии keyRatePoints", () => {
    const curve = resolveSandboxKeyRateCurve(CURVE_A_MACRO);
    expect(curve.kind).toBe("points");
    if (curve.kind === "points") {
      expect(curve.points).toHaveLength(3);
      expect(curve.spotPercent).toBe(14);
    }
    const coupons = floaterCouponsForSpec(floaterSpec(), AS_OF, END, CURVE_A_MACRO);
    expect(coupons.length).toBeGreaterThan(0);
  });
});
