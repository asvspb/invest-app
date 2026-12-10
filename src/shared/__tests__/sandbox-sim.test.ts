import { describe, expect, it } from "vitest";
import { simulateSandboxPortfolio } from "../sandbox-sim";
import type { SandboxMacroConfig, SandboxSecuritySpec, SandboxSimInput } from "../sandbox-types";

const BASE_MACRO: SandboxMacroConfig = {
  preset: "hist_10y",
  spotUsdRub: 80,
  spotGoldRubPerGram: 10_000,
  spotKeyRatePercent: 14,
  terminalKeyRatePercent: 8,
  rateHalfLifeYears: 2,
  inflationRubPercent: 4.4,
};

function makeSpec(overrides: Partial<SandboxSecuritySpec> & { secid: string }): SandboxSecuritySpec {
  return {
    isin: null, shortName: overrides.secid, kind: "ofz", assetClass: "ofz_pd_ladder",
    boardId: "TQOB", lotSize: 1, currency: "RUB", fxToRub: 1, cleanPriceRub: 1000,
    accruedIntRub: 0, dirtyLotCostRub: 1000, faceValueNative: 1000, matDate: "2030-06-01",
    offerDate: null, ytmPercent: 14, couponsNative: [], amortizationsNative: [],
    terPercent: 0, dividendYieldPercent: 0, expectedTotalReturnPercent: null,
    ldvEligible: true, spotGoldArt217Exempt: false, iis3BrokerWarningRu: null,
    ...overrides,
  };
}

function makeInput(overrides: Partial<SandboxSimInput> = {}): SandboxSimInput {
  return {
    asOfDate: "2026-12-10", horizonYears: 4, capitalRub: 1_000_000, iisOpenYear: 2026,
    reinvestMode: "fdm_curve", taxScaleMode: "2026_13_15", macro: BASE_MACRO,
    rows: [], specs: {}, ...overrides,
  };
}

describe("sandbox-sim core & taxes", () => {
  it("floors to integer lots and tracks uninvested cash remainder", () => {
    const ofz = makeSpec({ secid: "SU26242", dirtyLotCostRub: 1035, cleanPriceRub: 1035 });
    const res = simulateSandboxPortfolio(makeInput({
      capitalRub: 100_000,
      rows: [{ secid: "SU26242", weightPercent: 50, account: "iis3" }],
      specs: { SU26242: ofz },
    }));
    expect(res.rows[0]?.lots).toBe(48);
    expect(res.rows[0]?.investedRub).toBe(49_680);
    expect(res.rows[0]?.uninvestedCashRub).toBe(320);
    expect(res.uninvestedCashRub).toBe(50_320);
  });

  it("applies Art. 217 p. 17.1 unlimited exemption for GLDRUB_TOM vs LDV 12M cap for GOLD ETF on 30M BS (H=4)", () => {
    const spotGold = makeSpec({
      secid: "GLDRUB_TOM",
      kind: "spot_gold",
      assetClass: "gold",
      boardId: "CETS",
      dirtyLotCostRub: 10_000,
      cleanPriceRub: 10_000,
      faceValueNative: 0,
      matDate: null,
      ytmPercent: null,
      ldvEligible: false,
      spotGoldArt217Exempt: true,
      iis3BrokerWarningRu: "CETS недоступен на ИИС-3",
    });
    const etfGold = makeSpec({
      secid: "GOLD",
      kind: "fund_gold",
      assetClass: "gold",
      boardId: "TQTF",
      dirtyLotCostRub: 100,
      cleanPriceRub: 100,
      faceValueNative: 0,
      matDate: null,
      ytmPercent: null,
      terPercent: 0.66,
      ldvEligible: true,
      spotGoldArt217Exempt: false,
    });

    const resSpot = simulateSandboxPortfolio(makeInput({
      capitalRub: 30_000_000,
      horizonYears: 4,
      rows: [{ secid: "GLDRUB_TOM", weightPercent: 100, account: "bs" }],
      specs: { GLDRUB_TOM: spotGold },
    }));
    expect(resSpot.totalTaxRub).toBe(0);
    expect(Math.abs(resSpot.netFinalRub - 52_726_550)).toBeLessThanOrEqual(5);
    const resEtf = simulateSandboxPortfolio(makeInput({
      capitalRub: 30_000_000,
      horizonYears: 4,
      rows: [{ secid: "GOLD", weightPercent: 100, account: "bs" }],
      specs: { GOLD: etfGold },
    }));
    expect(Math.abs(resEtf.grossFinalRub - 51_348_289)).toBeLessThanOrEqual(5);
    expect(Math.abs(resEtf.totalTaxRub - 1_354_243)).toBeLessThanOrEqual(5);
    expect(Math.abs(resEtf.netFinalRub - 49_994_046)).toBeLessThanOrEqual(5);
  });

  it("warns on GLDRUB_TOM inside IIS-3 and taxes GLDRUB_TOM on BS when H=2 < 3 years", () => {
    const spotGold = makeSpec({
      secid: "GLDRUB_TOM",
      kind: "spot_gold",
      assetClass: "gold",
      boardId: "CETS",
      dirtyLotCostRub: 10_000,
      cleanPriceRub: 10_000,
      faceValueNative: 0,
      matDate: null,
      ldvEligible: false,
      spotGoldArt217Exempt: true,
      iis3BrokerWarningRu: "Секция CETS недоступна на ИИС-3",
    });

    const onIis = simulateSandboxPortfolio(makeInput({
      capitalRub: 1_000_000,
      horizonYears: 5,
      rows: [{ secid: "GLDRUB_TOM", weightPercent: 100, account: "iis3" }],
      specs: { GLDRUB_TOM: spotGold },
    }));
    expect(onIis.warningsRu.some((w) => w.includes("CETS"))).toBe(true);
    const shortBs = simulateSandboxPortfolio(makeInput({
      capitalRub: 1_000_000,
      horizonYears: 2,
      rows: [{ secid: "GLDRUB_TOM", weightPercent: 100, account: "bs" }],
      specs: { GLDRUB_TOM: spotGold },
    }));
    expect(shortBs.totalTaxRub).toBeGreaterThan(0);
  });

  it("revalues long OFZ (T_mat > H) upward via priceBondByYield when key rate falls 14% -> 8%", () => {
    const longOfz = makeSpec({
      secid: "SU26238",
      cleanPriceRub: 600,
      dirtyLotCostRub: 600,
      faceValueNative: 1000,
      matDate: "2036-12-10",
      ytmPercent: 15.0,
      couponsNative: Array.from({ length: 20 }, (_, i) => ({
        date: `${2027 + Math.floor(i / 2)}-${i % 2 === 0 ? "06" : "12"}-01`,
        value: 35.4,
      })),
    });
    const res = simulateSandboxPortfolio(makeInput({
      capitalRub: 600_000,
      horizonYears: 4,
      rows: [{ secid: "SU26238", weightPercent: 100, account: "iis3" }],
      specs: { SU26238: longOfz },
    }));
    expect(res.rows[0]!.terminalProceedsGrossRub).toBeGreaterThan(600_000);
    expect(res.xirrNetPercent).toBeGreaterThan(14);
  });

  it("grows USD replacement bond coupons by USD/RUB trajectory and reflects FX revaluation at maturity", () => {
    const repBond = makeSpec({
      secid: "GAZ30USD",
      kind: "replacement_bond",
      assetClass: "replacement_bonds",
      boardId: "TQCB",
      currency: "USD",
      fxToRub: 80,
      cleanPriceRub: 80_000,
      dirtyLotCostRub: 80_000,
      faceValueNative: 1000,
      matDate: "2030-12-01",
      ytmPercent: 7.0,
      couponsNative: [
        { date: "2027-06-01", value: 35 },
        { date: "2027-12-01", value: 35 },
        { date: "2028-06-01", value: 35 },
        { date: "2028-12-01", value: 35 },
      ],
    });
    const res10 = simulateSandboxPortfolio(makeInput({
      capitalRub: 800_000,
      horizonYears: 4,
      macro: { ...BASE_MACRO, preset: "hist_10y" },
      rows: [{ secid: "GAZ30USD", weightPercent: 100, account: "bs" }],
      specs: { GAZ30USD: repBond },
    }));
    const res15 = simulateSandboxPortfolio(makeInput({
      capitalRub: 800_000,
      horizonYears: 4,
      macro: { ...BASE_MACRO, preset: "hist_15y" },
      rows: [{ secid: "GAZ30USD", weightPercent: 100, account: "bs" }],
      specs: { GAZ30USD: repBond },
    }));
    expect(res15.rows[0]!.couponsAndDivsGrossRub).toBeGreaterThan(res10.rows[0]!.couponsAndDivsGrossRub);
    expect(res15.grossFinalRub).toBeGreaterThan(res10.grossFinalRub);
  });

  it("taxes equity dividends yearly inside IIS-3 while keeping price gain exempt at H=5", () => {
    const sber = makeSpec({
      secid: "SBER",
      kind: "equity",
      assetClass: "index_equities",
      boardId: "TQBR",
      dirtyLotCostRub: 300,
      cleanPriceRub: 300,
      faceValueNative: 0,
      matDate: null,
      ytmPercent: null,
      dividendYieldPercent: 10,
      expectedTotalReturnPercent: 16,
    });
    const res = simulateSandboxPortfolio(makeInput({
      capitalRub: 1_500_000,
      horizonYears: 5,
      iisOpenYear: 2026,
      rows: [{ secid: "SBER", weightPercent: 100, account: "iis3" }],
      specs: { SBER: sber },
    }));
    expect(res.iisTermStatus.iisExempt).toBe(true);
    expect(res.totalTaxRub).toBeGreaterThan(0);
    expect(res.taxSavedByExemptionsRub).toBeGreaterThan(0);
    expect(res.warningsRu.some((w) => w.includes("Дивиденды акций"))).toBe(true);
  });

  it("revokes IIS-3 tax exemption on early closure (openYear=2026, H=4 -> 2030 < 2031)", () => {
    const fdm = makeSpec({
      secid: "LQDT",
      kind: "fund_mm",
      assetClass: "money_market",
      boardId: "TQTF",
      dirtyLotCostRub: 100,
      cleanPriceRub: 100,
      faceValueNative: 0,
      matDate: null,
      ytmPercent: null,
      terPercent: 0.29,
    });
    const res = simulateSandboxPortfolio(makeInput({
      capitalRub: 1_000_000,
      horizonYears: 4,
      iisOpenYear: 2026,
      rows: [{ secid: "LQDT", weightPercent: 100, account: "iis3" }],
      specs: { LQDT: fdm },
    }));
    expect(res.iisTermStatus.iisExempt).toBe(false);
    expect(res.taxSavedByExemptionsRub).toBe(0);
    expect(res.totalTaxRub).toBeGreaterThan(50_000);
    expect(res.warningsRu.some((w) => w.includes("Досрочное закрытие ИИС-3"))).toBe(true);
  });

  it("aggregates BS coupon income across multiple bonds for 2.4M progressive NDFL threshold", () => {
    const b1 = makeSpec({
      secid: "BOND1",
      dirtyLotCostRub: 1000,
      cleanPriceRub: 1000,
      faceValueNative: 1000,
      matDate: "2027-12-10",
      couponsNative: [{ date: "2027-06-01", value: 150 }],
    });
    const b2 = makeSpec({
      secid: "BOND2",
      dirtyLotCostRub: 1000,
      cleanPriceRub: 1000,
      faceValueNative: 1000,
      matDate: "2027-12-10",
      couponsNative: [{ date: "2027-06-01", value: 150 }],
    });
    const res = simulateSandboxPortfolio(makeInput({
      capitalRub: 20_000_000,
      horizonYears: 1,
      reinvestMode: "none",
      taxScaleMode: "2026_13_15",
      rows: [
        { secid: "BOND1", weightPercent: 50, account: "bs" },
        { secid: "BOND2", weightPercent: 50, account: "bs" },
      ],
      specs: { BOND1: b1, BOND2: b2 },
    }));
    // 1.5M + 1.5M = 3.0M -> 2.4M * 13% + 0.6M * 15% = 312,000 + 90,000 = 402,000 RUB; principal 20M preserved
    expect(res.totalTaxRub).toBe(402_000);
    expect(res.netFinalRub).toBe(22_598_000);
    expect(res.xirrNetPercent).toBeGreaterThan(12);

    const resFdm = simulateSandboxPortfolio(makeInput({
      capitalRub: 20_000_000, horizonYears: 1, reinvestMode: "fdm_curve", taxScaleMode: "2026_13_15",
      rows: [{ secid: "UNKNOWN_FIRST", weightPercent: 10, account: "bs" }, { secid: "BOND1", weightPercent: 90, account: "bs" }],
      specs: { BOND1: b1 },
    }));
    expect(resFdm.rows).toHaveLength(1);
    expect(resFdm.rows[0]!.reinvestGainGrossRub).toBeGreaterThan(0);
    expect(resFdm.xirrNetPercent).toBeGreaterThan(13);
  });
});
