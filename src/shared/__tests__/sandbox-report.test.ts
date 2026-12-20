import { describe, expect, it } from "vitest";
import { buildSandboxOperationsReport, filterReportOperations } from "../sandbox-report";
import { simulateSandboxPortfolio } from "../sandbox-sim";
import type {
  SandboxAccount,
  SandboxEntryMode,
  SandboxMacroConfig,
  SandboxReinvestMode,
  SandboxSecuritySpec,
  SandboxSimInput,
} from "../sandbox-types";

const AS_OF = "2026-12-20";

const PEAKING_MACRO: SandboxMacroConfig = {
  preset: "hist_10y",
  spotUsdRub: 90,
  spotGoldRubPerGram: 7500,
  spotKeyRatePercent: 14,
  terminalKeyRatePercent: 8,
  rateHalfLifeYears: 2,
  keyRatePoints: [
    { months: 0, ratePercent: 14 },
    { months: 12, ratePercent: 17 },
    { months: 36, ratePercent: 11 },
    { months: 60, ratePercent: 8 },
  ],
  inflationRubPercent: 5,
};

function makeSpecs(): Record<string, SandboxSecuritySpec> {
  return {
    LQDT: {
      secid: "LQDT", isin: null, shortName: "ВИМ Ликвидность", kind: "fund_mm",
      assetClass: "money_market", boardId: "TQTF", lotSize: 1, currency: "RUB", fxToRub: 1,
      cleanPriceRub: 1.65, accruedIntRub: 0, dirtyLotCostRub: 1.65, faceValueNative: 1.65,
      matDate: null, offerDate: null, ytmPercent: null, couponsNative: [], amortizationsNative: [],
      terPercent: 0.29, dividendYieldPercent: 0, expectedTotalReturnPercent: null,
      ldvEligible: true, spotGoldArt217Exempt: false, iis3BrokerWarningRu: null,
    },
    GLDRUB_TOM: {
      secid: "GLDRUB_TOM", isin: null, shortName: "Золото (спот)", kind: "spot_gold",
      assetClass: "gold", boardId: "CETS", lotSize: 1, currency: "RUB", fxToRub: 1,
      cleanPriceRub: 7500, accruedIntRub: 0, dirtyLotCostRub: 7500, faceValueNative: 7500,
      matDate: null, offerDate: null, ytmPercent: null, couponsNative: [], amortizationsNative: [],
      terPercent: 0, dividendYieldPercent: 0, expectedTotalReturnPercent: null,
      ldvEligible: false, spotGoldArt217Exempt: true, iis3BrokerWarningRu: null,
    },
    SU26254RMFS1: {
      secid: "SU26254RMFS1", isin: "RU000A1078X0", shortName: "ОФЗ 26254", kind: "ofz",
      assetClass: "ofz_pd_ladder", boardId: "TQOB", lotSize: 1, currency: "RUB", fxToRub: 1,
      cleanPriceRub: 880, accruedIntRub: 20, dirtyLotCostRub: 900, faceValueNative: 1000,
      matDate: "2040-10-03", offerDate: null, ytmPercent: 15.2,
      couponsNative: [
        { date: "2027-04-20", value: 64.82 },
        { date: "2027-10-20", value: 64.82 },
        { date: "2028-04-19", value: 64.82 },
        { date: "2028-10-18", value: 64.82 },
        { date: "2029-04-18", value: 64.82 },
        { date: "2029-10-17", value: 64.82 },
        { date: "2030-04-17", value: 64.82 },
        { date: "2030-10-16", value: 64.82 },
        { date: "2031-04-16", value: 64.82 },
        { date: "2031-10-15", value: 64.82 },
      ],
      amortizationsNative: [],
      terPercent: 0, dividendYieldPercent: 0, expectedTotalReturnPercent: null,
      ldvEligible: true, spotGoldArt217Exempt: false, iis3BrokerWarningRu: null,
    },
    SU29018RMFS7: {
      secid: "SU29018RMFS7", isin: "RU000A104X05", shortName: "ОФЗ 29018 ПК", kind: "ofz",
      assetClass: "ofz_pd_ladder", boardId: "TQOB", lotSize: 1, currency: "RUB", fxToRub: 1,
      cleanPriceRub: 990, accruedIntRub: 15, dirtyLotCostRub: 1005, faceValueNative: 1000,
      matDate: "2031-11-26", offerDate: null, ytmPercent: null,
      couponModel: "floating", couponPeriodDays: 91, floaterBenchmark: "RUONIA", floaterSpreadPp: 0,
      couponsNative: [
        { date: "2027-02-24", value: 35 },
        { date: "2027-05-26", value: 35 },
      ],
      amortizationsNative: [],
      terPercent: 0, dividendYieldPercent: 0, expectedTotalReturnPercent: null,
      ldvEligible: true, spotGoldArt217Exempt: false, iis3BrokerWarningRu: null,
    },
  };
}

function makeOwnerInput(overrides?: Partial<SandboxSimInput>): SandboxSimInput {
  return {
    asOfDate: AS_OF,
    capitalRub: 20_000_000,
    horizonYears: 5,
    iisOpenYear: 2026,
    reinvestMode: "fdm_curve",
    taxScaleMode: "2026_13_15",
    entryMode: "auto_balanced",
    macro: PEAKING_MACRO,
    rows: [
      { secid: "LQDT", weightPercent: 10, account: "iis3" },
      { secid: "GLDRUB_TOM", weightPercent: 10, account: "iis3" },
      { secid: "SU26254RMFS1", weightPercent: 70, account: "iis3" },
      { secid: "SU29018RMFS7", weightPercent: 10, account: "iis3" },
    ],
    specs: makeSpecs(),
    ...overrides,
  };
}

describe("buildSandboxOperationsReport", () => {
  it("matches owner case 20M IIS-3 5y staged 1:1 in float", () => {
    const input = makeOwnerInput();
    const sim = simulateSandboxPortfolio(input);
    const report = buildSandboxOperationsReport(input);

    expect(report.reconciliation.isExactMatch).toBe(true);
    expect(Math.abs(report.reconciliation.diffGrossRub)).toBeLessThan(0.01);
    expect(Math.abs(report.reconciliation.diffTaxRub)).toBeLessThan(0.01);
    expect(Math.abs(report.reconciliation.diffNetRub)).toBeLessThan(0.01);

    expect(report.initialAllocations).toHaveLength(4);
    const allocSum = report.initialAllocations.reduce(
      (s, a) => s + a.investedAtStartRub + a.parkedInBufferRub + a.uninvestedCashRub,
      0,
    );
    expect(Math.abs(allocSum - input.capitalRub)).toBeLessThan(1);

    const ofzOps = report.operations.filter((o) => o.secid === "SU26254RMFS1");
    expect(ofzOps.some((o) => o.kind === "buffer_park")).toBe(true);
    expect(ofzOps.some((o) => o.kind === "buffer_release")).toBe(true);
    expect(ofzOps.some((o) => o.kind === "buy")).toBe(true);

    // 1-based tranche numbering: 3 tranches -> deferred are #2 and #3 (no off-by-one #4)
    const parkOps = ofzOps.filter((o) => o.kind === "buffer_park");
    expect(parkOps.map((o) => o.detailsRu)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Транш #2"),
        expect.stringContaining("Транш #3"),
      ]),
    );
    expect(parkOps.some((o) => o.detailsRu.includes("Транш #4"))).toBe(false);

    // No double-count of parked buffer at month 0 (buffer + securities + cash ≈ capital)
    const m0 = report.monthlyTimeline[0]!;
    expect(m0.bufferBalanceRub).toBeGreaterThan(0);
    expect(Math.abs((m0.bufferBalanceRub + m0.securitiesValueRub + m0.cashBalanceRub) - input.capitalRub)).toBeLessThan(1);

    const traceGainSum = report.reinvestTrace.reduce((s, t) => s + t.growthToEndRub, 0);
    const simGainSum = sim.rows.reduce((s, r) => s + r.reinvestGainGrossRub, 0);
    expect(Math.abs(traceGainSum - simGainSum)).toBeLessThan(sim.rows.length + 1);

    const lastOp = report.operations[report.operations.length - 1]!;
    expect(lastOp.kind).toBe("withdraw");
    expect(lastOp.amountRub).toBeCloseTo(report.reconciliation.netFinalExactRub, 6);

    expect(report.monthlyTimeline).toHaveLength(61);
    expect(report.monthlyTimeline[0]!.date).toBe(AS_OF);
    expect(report.monthlyTimeline[60]!.date).toBe(report.endDate);
  });

  const entryModes: SandboxEntryMode[] = ["lump_sum", "auto_balanced"];
  const reinvestModes: SandboxReinvestMode[] = ["fdm_curve", "target_roll", "none"];
  const accounts: SandboxAccount[] = ["iis3", "bs"];

  for (const entryMode of entryModes) {
    for (const reinvestMode of reinvestModes) {
      for (const account of accounts) {
        it(`reconciles 1:1 for ${entryMode} / ${reinvestMode} / ${account}`, () => {
          const input = makeOwnerInput({
            entryMode,
            reinvestMode,
            rows: [
              { secid: "LQDT", weightPercent: 10, account },
              { secid: "GLDRUB_TOM", weightPercent: 10, account },
              { secid: "SU26254RMFS1", weightPercent: 70, account },
              { secid: "SU29018RMFS7", weightPercent: 10, account },
            ],
          });
          const report = buildSandboxOperationsReport(input);
          expect(report.reconciliation.isExactMatch).toBe(true);
          if (reinvestMode === "none") {
            expect(report.reinvestTrace).toHaveLength(0);
            expect(report.operations.some((o) => o.kind === "reinvest")).toBe(false);
          }
        });
      }
    }
  }

  it("handles empty basket, zero capital, and fractional horizon", () => {
    const emptyReport = buildSandboxOperationsReport(makeOwnerInput({ rows: [] }));
    expect(emptyReport.reconciliation.isExactMatch).toBe(true);
    expect(emptyReport.operations.map((o) => o.kind)).toEqual(["deposit", "withdraw"]);

    const zeroCapReport = buildSandboxOperationsReport(makeOwnerInput({ capitalRub: 0 }));
    expect(zeroCapReport.reconciliation.isExactMatch).toBe(true);
    expect(zeroCapReport.operations.some((o) => o.kind === "deposit")).toBe(false);

    const fracReport = buildSandboxOperationsReport(makeOwnerInput({ horizonYears: 3.5 }));
    expect(fracReport.reconciliation.isExactMatch).toBe(true);
    expect(fracReport.monthlyTimeline).toHaveLength(43);
    expect(fracReport.monthlyTimeline[42]!.date).toBe(fracReport.endDate);
  });

  it("filters operations by scope, secid, and kinds", () => {
    const report = buildSandboxOperationsReport(makeOwnerInput({
      rows: [
        { secid: "SU26254RMFS1", weightPercent: 50, account: "iis3" },
        { secid: "LQDT", weightPercent: 50, account: "bs" },
      ],
    }));
    const onlyIis = filterReportOperations(report.operations, { scope: "iis3", secid: null, kinds: null });
    expect(onlyIis.every((o) => o.account === "iis3" || o.account === "portfolio")).toBe(true);

    const onlyOfzBuy = filterReportOperations(report.operations, {
      scope: "all", secid: "SU26254RMFS1", kinds: ["buy"],
    });
    expect(onlyOfzBuy.length).toBeGreaterThan(0);
    expect(onlyOfzBuy.every((o) => o.secid === "SU26254RMFS1" && o.kind === "buy")).toBe(true);
  });
});
