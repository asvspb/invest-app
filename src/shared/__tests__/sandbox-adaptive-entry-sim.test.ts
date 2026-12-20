import { describe, expect, it } from "vitest";
import { addDaysIso } from "../sandbox-instrument-flows";
import { buildSandboxOperationsReport } from "../sandbox-report";
import { simulateSandboxPortfolio } from "../sandbox-sim";
import type { SandboxMacroConfig, SandboxSecuritySpec, SandboxSimInput } from "../sandbox-types";

const AS_OF = "2026-12-20";

function makeCoupons(startIso: string, matYears: number, value = 49): SandboxSecuritySpec["couponsNative"] {
  const count = Math.round(matYears * 2);
  return Array.from({ length: count }, (_, i) => ({
    date: addDaysIso(startIso, Math.round((i + 1) * 182.5)),
    value,
  }));
}

function makeBondSpec(overrides: Partial<SandboxSecuritySpec> = {}): SandboxSecuritySpec {
  const matYears = 10;
  return {
    secid: "SU26243RMFS4",
    isin: "RU000A106E90",
    shortName: "ОФЗ 26243",
    kind: "ofz",
    assetClass: "ofz_pd_ladder",
    boardId: "TQOB",
    lotSize: 1,
    currency: "RUB",
    fxToRub: 1,
    cleanPriceRub: 750,
    accruedIntRub: 12,
    dirtyLotCostRub: 762,
    faceValueNative: 1000,
    matDate: addDaysIso(AS_OF, matYears * 365),
    offerDate: null,
    ytmPercent: 14,
    couponsNative: makeCoupons(AS_OF, matYears, 49),
    amortizationsNative: [],
    dividendYieldPercent: 0,
    terPercent: 0,
    expectedTotalReturnPercent: null,
    ldvEligible: true,
    spotGoldArt217Exempt: false,
    iis3BrokerWarningRu: null,
    couponModel: "fixed",
    couponPeriodDays: 182,
    ...overrides,
  };
}

function makeInput(entryMode: SandboxSimInput["entryMode"]): SandboxSimInput {
  const macro: SandboxMacroConfig = {
    preset: "hist_10y",
    spotUsdRub: 90,
    spotGoldRubPerGram: 8000,
    spotKeyRatePercent: 14,
    terminalKeyRatePercent: 10,
    rateHalfLifeYears: 1.5,
    keyRatePoints: [
      { months: 6, ratePercent: 22 },
      { months: 24, ratePercent: 10 },
      { months: 36, ratePercent: 10 },
    ],
    inflationRubPercent: 5,
  };
  const spec = makeBondSpec();
  return {
    asOfDate: AS_OF,
    horizonYears: 5,
    capitalRub: 100_000,
    iisOpenYear: 2026,
    reinvestMode: "fdm_curve",
    taxScaleMode: "2026_13_15",
    entryMode,
    macro,
    rows: [{ secid: spec.secid, weightPercent: 100, account: "iis3" }],
    specs: { [spec.secid]: spec },
  };
}

describe("sandbox-adaptive-entry simulator integration", () => {
  it("buildSandboxOperationsReport с auto_adaptive (m* > 0): initialLots === 0, isExactMatch, buffer_park → buffer_release → buy", () => {
    const input = makeInput("auto_adaptive");
    const sim = simulateSandboxPortfolio(input);
    expect(sim.entryPlan).toBeDefined();
    expect(sim.entryPlan?.mode).toBe("auto_adaptive");
    expect(sim.entryPlan?.reasonRu).toContain("Оптимально подождать");
    expect((sim.entryPlan?.adaptiveAdvantagePercent ?? 0)).toBeGreaterThan(0);

    const row = sim.rows[0];
    expect(row?.initialLots).toBe(0);
    expect((row?.lots ?? 0)).toBeGreaterThan(0);

    const report = buildSandboxOperationsReport(input);
    expect(report.reconciliation.isExactMatch).toBe(true);

    const kinds = report.operations.map((op) => op.kind);
    const parkIdx = kinds.indexOf("buffer_park");
    const releaseIdx = kinds.indexOf("buffer_release");
    const buyIdx = kinds.indexOf("buy");
    expect(parkIdx).toBeGreaterThanOrEqual(0);
    expect(releaseIdx).toBeGreaterThan(parkIdx);
    expect(buyIdx).toBeGreaterThan(parkIdx);
  });

  it("строка с weightPercent: 0 не попадает в reasonRu и adaptiveAdvantagePercent", () => {
    const base = makeInput("auto_adaptive");
    const spec = base.specs.SU26243RMFS4!;
    const lqdtSpec = makeBondSpec({
      secid: "LQDT",
      shortName: "LQDT",
      kind: "fund_mm",
      assetClass: "money_market",
      couponModel: undefined,
      couponsNative: [],
      matDate: null,
      dirtyLotCostRub: 2.1,
      ytmPercent: null,
    });
    const sim = simulateSandboxPortfolio({
      ...base,
      rows: [
        { secid: "LQDT", weightPercent: 100, account: "iis3" },
        { secid: spec.secid, weightPercent: 0, account: "iis3" },
      ],
      specs: { LQDT: lqdtSpec, [spec.secid]: spec },
    });
    expect(sim.entryPlan?.parkedAtStartRub).toBe(0);
    expect(sim.entryPlan?.adaptiveAdvantagePercent).toBeUndefined();
    expect(sim.entryPlan?.reasonRu).not.toContain("Оптимально подождать");
  });

  it("на падающей кривой auto_adaptive совпадает с lump_sum и имеет пустое расписание", () => {
    const base = makeInput("auto_adaptive");
    const fallingMacro: SandboxMacroConfig = {
      ...base.macro,
      spotKeyRatePercent: 16,
      terminalKeyRatePercent: 8,
      keyRatePoints: [
        { months: 12, ratePercent: 12 },
        { months: 24, ratePercent: 9 },
        { months: 36, ratePercent: 8 },
      ],
    };
    const adaptive = simulateSandboxPortfolio({ ...base, macro: fallingMacro, entryMode: "auto_adaptive" });
    const lump = simulateSandboxPortfolio({ ...base, macro: fallingMacro, entryMode: "lump_sum" });
    expect(adaptive.netFinalRub).toBe(lump.netFinalRub);
    expect(adaptive.entryPlan?.schedule).toHaveLength(0);
  });
});
