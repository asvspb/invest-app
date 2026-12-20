import { describe, expect, it } from "vitest";
import { addDaysIso, computeInstrumentFlows } from "../sandbox-instrument-flows";
import { priceFixedRubBondAtDate, priceLongBondAtEnd } from "../sandbox-bond-exit";
import { isStagedEntryCandidate, resolveEntryTranches } from "../sandbox-entry-plan";
import { simulateSandboxPortfolio } from "../sandbox-sim";
import { runTaxLedger } from "../sandbox-tax-ledger";
import type { KeyRateCurve } from "../key-rate-curve";
import type {
  SandboxEntryMode, SandboxEntryPlanSummary, SandboxMacroConfig, SandboxReinvestMode, SandboxSecuritySpec, SandboxSimInput,
} from "../sandbox-types";
const AS_OF = "2026-12-20";
const DAY_MS = 86_400_000;
const COUPON_STEP_DAYS = 182;
const ROSE = [{ months: 12, ratePercent: 17 }, { months: 36, ratePercent: 12 }, { months: 60, ratePercent: 15 }];
type Points = SandboxMacroConfig["keyRatePoints"];
function macro(points: Points = ROSE, spotKeyRatePercent = 14): SandboxMacroConfig {
  return { preset: "custom", spotUsdRub: 80, spotGoldRubPerGram: 10_000, spotKeyRatePercent,
    terminalKeyRatePercent: points?.at(-1)?.ratePercent ?? 18, rateHalfLifeYears: 2, keyRatePoints: points, inflationRubPercent: 4.4 };
}
function makeSpec(o: Partial<SandboxSecuritySpec> & { secid: string }): SandboxSecuritySpec {
  return {
    isin: null, shortName: o.secid, kind: "ofz", assetClass: "ofz_pd_ladder", boardId: "TQOB", lotSize: 1,
    currency: "RUB", fxToRub: 1, cleanPriceRub: 1000, accruedIntRub: 0, dirtyLotCostRub: 1000,
    faceValueNative: 1000, matDate: "2030-06-01", offerDate: null, ytmPercent: 14, couponsNative: [],
    amortizationsNative: [], terPercent: 0, dividendYieldPercent: 0, expectedTotalReturnPercent: null,
    ldvEligible: true, spotGoldArt217Exempt: false, iis3BrokerWarningRu: null, ...o,
  };
}
function couponsBack(matDate: string, value: number): Array<{ date: string; value: number }> {
  const out: Array<{ date: string; value: number }> = [];
  let d = matDate;
  while (d > AS_OF) {
    out.push({ date: d, value });
    d = new Date(Date.parse(d) - COUPON_STEP_DAYS * DAY_MS).toISOString().slice(0, 10);
  }
  return out.reverse();
}
const ofz26254 = (o: Partial<SandboxSecuritySpec> = {}): SandboxSecuritySpec => makeSpec({
  secid: "SU26254RMFS1", shortName: "ОФЗ 26254", dirtyLotCostRub: 810, cleanPriceRub: 810,
  matDate: "2037-05-20", ytmPercent: 16.5, couponsNative: couponsBack("2037-05-20", 60), ...o,
});
const lqdt = (): SandboxSecuritySpec => makeSpec({
  secid: "LQDT", kind: "fund_mm", assetClass: "money_market", boardId: "TQTF", dirtyLotCostRub: 100,
  cleanPriceRub: 100, faceValueNative: 0, matDate: null, ytmPercent: null, terPercent: 0.29,
});
const goldSpot = (): SandboxSecuritySpec => makeSpec({
  secid: "GLDRUB_TOM", kind: "spot_gold", assetClass: "gold", boardId: "CETS", dirtyLotCostRub: 10_000,
  cleanPriceRub: 10_000, faceValueNative: 0, matDate: null, ytmPercent: null,
  ldvEligible: false, spotGoldArt217Exempt: true,
});
function makeInput(overrides: Partial<SandboxSimInput> = {}): SandboxSimInput {
  return {
    asOfDate: AS_OF, horizonYears: 5, capitalRub: 20_000_000, iisOpenYear: 2026, reinvestMode: "fdm_curve",
    taxScaleMode: "2026_13_15", macro: macro(), rows: [], specs: {}, ...overrides,
  };
}
function portfolioInput(entryMode: SandboxEntryMode, macroCfg: SandboxMacroConfig = macro()): SandboxSimInput {
  return makeInput({
    entryMode, macro: macroCfg,
    rows: [
      { secid: "LQDT", weightPercent: 15, account: "iis3" },
      { secid: "SU26254RMFS1", weightPercent: 70, account: "iis3" },
      { secid: "GLDRUB_TOM", weightPercent: 15, account: "bs" },
    ],
    specs: { LQDT: lqdt(), SU26254RMFS1: ofz26254(), GLDRUB_TOM: goldSpot() },
  });
}
function bondInput(
  entryMode: SandboxEntryMode, account: "iis3" | "bs", macroCfg: SandboxMacroConfig,
  overrides: Partial<SandboxSimInput> = {},
): SandboxSimInput {
  return makeInput({
    entryMode, macro: macroCfg, capitalRub: 20_000_000, horizonYears: 5,
    rows: [{ secid: "SU26254RMFS1", weightPercent: 100, account }],
    specs: { SU26254RMFS1: ofz26254() }, ...overrides,
  });
}
function bondFlow(entryMode: SandboxEntryMode, account: "iis3" | "bs", macroCfg: SandboxMacroConfig, h = 5, reinvest: SandboxReinvestMode = "fdm_curve") {
  return computeInstrumentFlows(
    0, { secid: "SU26254RMFS1", weightPercent: 100, account }, ofz26254(), 20_000_000, AS_OF,
    addDaysIso(AS_OF, h * 365), h, macroCfg, reinvest, entryMode,
  );
}
const curve = (spot: number, points: Array<{ months: number; ratePercent: number }>): KeyRateCurve =>
  ({ kind: "points", spotPercent: spot, points });
describe("sandbox-entry-plan: классификация", () => {
  it.each([
    ["ОФЗ-ПД > 2л RUB", ofz26254(), true],
    ["корп. фикс > 2л RUB", makeSpec({ secid: "OBLG", kind: "corp_bond", assetClass: "corporate_bonds",
      boardId: "TQCB", matDate: "2030-06-01", couponsNative: [{ date: "2027-06-01", value: 50 }], couponModel: "fixed" }), true],
    ["GLDRUB_TOM", goldSpot(), false],
    ["GOLD ETF", makeSpec({ secid: "GOLD", kind: "fund_gold", assetClass: "gold", matDate: null }), false],
    ["LQDT", lqdt(), false],
    ["floating", ofz26254({ couponModel: "floating" }), false],
    ["floating_unsupported", ofz26254({ couponModel: "floating_unsupported" }), false],
    ["короткая 1.5 г.", ofz26254({ matDate: addDaysIso(AS_OF, 548),
      couponsNative: couponsBack(addDaysIso(AS_OF, 548), 60) }), false],
    ["USD", ofz26254({ currency: "USD", fxToRub: 80 }), false],
    ["CNY", ofz26254({ currency: "CNY", fxToRub: 12 }), false],
    ["акция", makeSpec({ secid: "SBER", kind: "equity", assetClass: "index_equities", matDate: null }), false],
    ["без купонов", ofz26254({ couponsNative: [] }), false],
  ])("%s → %s", (_label, spec, expected) => {
    expect(isStagedEntryCandidate(spec as SandboxSecuritySpec, AS_OF)).toBe(expected);
  });
});
describe("sandbox-entry-plan: resolveEntryTranches", () => {
  it("плоская/падающая 14→12→10→8: авто-режимы дают один транш t=0", () => {
    const falling = curve(14, [{ months: 12, ratePercent: 12 }, { months: 36, ratePercent: 10 }, { months: 60, ratePercent: 8 }]);
    for (const mode of ["auto_balanced", "auto_peak", "lump_sum"] as const)
      expect(resolveEntryTranches(mode, falling, 5).tranches).toEqual([{ offsetMonths: 0, share: 1 }]);
    expect(resolveEntryTranches("split_50_50", falling, 5).tranches)
      .toEqual([{ offsetMonths: 0, share: 0.5 }, { offsetMonths: 12, share: 0.5 }]);
    expect(resolveEntryTranches("dca_4q", falling, 5).tranches.map((t) => t.offsetMonths)).toEqual([0, 3, 6, 9]);
  });
  it("растущая 14→17(12)→12(36)→15(60), H=5: все 5 режимов", () => {
    const rose = curve(14, ROSE);
    const balanced = resolveEntryTranches("auto_balanced", rose, 5);
    expect(balanced.peakMonths).toBe(12);
    expect(balanced.deltaPeakPp).toBeCloseTo(3, 6);
    expect(balanced.tranches.map((t) => t.offsetMonths)).toEqual([0, 6, 12]);
    expect(balanced.tranches.map((t) => t.share)).toEqual([1 / 3, 1 / 3, 1 / 3]);
    expect(resolveEntryTranches("auto_peak", rose, 5).tranches.map((t) => t.share)).toEqual([0.25, 0.35, 0.4]);
    expect(resolveEntryTranches("split_50_50", rose, 5).tranches)
      .toEqual([{ offsetMonths: 0, share: 0.5 }, { offsetMonths: 12, share: 0.5 }]);
    const dca = resolveEntryTranches("dca_4q", rose, 5);
    expect(dca.tranches.map((t) => t.offsetMonths)).toEqual([0, 3, 6, 9]);
    expect(dca.tranches.map((t) => t.share)).toEqual([0.25, 0.25, 0.25, 0.25]);
  });
  it("сильный рост 14→20(12)→16→12: peakMonths=12, deltaPeakPp=6", () => {
    const strong = curve(14, [{ months: 12, ratePercent: 20 }, { months: 36, ratePercent: 16 }, { months: 60, ratePercent: 12 }]);
    const res = resolveEntryTranches("auto_peak", strong, 5);
    expect(res.peakMonths).toBe(12);
    expect(res.deltaPeakPp).toBeCloseTo(6, 6);
  });
  it("пик 3м → схлопывание mid>=peak → 2 транша [0, 3]", () => {
    const peak3 = curve(14, [{ months: 3, ratePercent: 17 }, { months: 12, ratePercent: 12 }, { months: 36, ratePercent: 10 }]);
    expect(resolveEntryTranches("auto_balanced", peak3, 5).tranches)
      .toEqual([{ offsetMonths: 0, share: 0.5 }, { offsetMonths: 3, share: 0.5 }]);
    expect(resolveEntryTranches("auto_peak", peak3, 5).tranches)
      .toEqual([{ offsetMonths: 0, share: 0.4 }, { offsetMonths: 3, share: 0.6 }]);
  });
  it("граничный горизонт: H=0.5 dca_4q → [0, 3]; H=3 пик 36м не выходит за endDate", () => {
    expect(resolveEntryTranches("dca_4q", curve(14, ROSE), 0.5).tranches)
      .toEqual([{ offsetMonths: 0, share: 0.5 }, { offsetMonths: 3, share: 0.5 }]);
    const latePeak = curve(14, [{ months: 12, ratePercent: 15 }, { months: 36, ratePercent: 18 }, { months: 60, ratePercent: 12 }]);
    const res = resolveEntryTranches("auto_balanced", latePeak, 3);
    const endDate = addDaysIso(AS_OF, 3 * 365);
    expect(res.tranches.length).toBeGreaterThan(1);
    for (const t of res.tranches)
      expect(addDaysIso(AS_OF, Math.round((t.offsetMonths / 12) * 365)) < endDate).toBe(true);
  });
  it("кривая exp сканируется шагом 6 мес. до maxMonths", () => {
    const exp: KeyRateCurve = { kind: "exp", spotPercent: 10, terminalPercent: 20, halfLifeYears: 2 };
    const res = resolveEntryTranches("auto_balanced", exp, 5);
    expect(res.peakMonths).toBeGreaterThan(0);
    expect(res.peakMonths % 6).toBe(0);
    expect(res.peakMonths).toBeLessThanOrEqual(36);
  });
});
describe("sandbox-entry-plan: цена входа и lump_sum инвариант", () => {
  it("priceFixedRubBondAtDate === priceLongBondAtEnd; 14→17→12→15 даёт ~815→762→715", () => {
    const spec = ofz26254();
    const endDate = addDaysIso(AS_OF, 5 * 365);
    const cfg = macro();
    expect(priceFixedRubBondAtDate(spec, 1000, endDate, 5, cfg).dirtyPriceNative).toBeCloseTo(priceLongBondAtEnd(spec, 1000, endDate, 5, cfg), 10);
    const at = (m: number, t: number): number =>
      priceFixedRubBondAtDate(spec, 1000, addDaysIso(AS_OF, Math.round((m / 12) * 365)), t, cfg).dirtyPriceNative;
    const d0 = at(0, 0), d6 = at(6, 183 / 365), d12 = at(12, 1);
    expect(Math.abs(d0 - 815)).toBeLessThan(10);
    expect(Math.abs(d6 - 762)).toBeLessThan(10);
    expect(Math.abs(d12 - 715)).toBeLessThan(10);
    expect(d12).toBeLessThan(d6);
    expect(d6).toBeLessThan(d0);
  });
  it("побитовый инвариант lump_sum", () => {
    const input = portfolioInput("lump_sum");
    const base = simulateSandboxPortfolio({ ...input, entryMode: undefined });
    expect(simulateSandboxPortfolio(input)).toEqual(base);
    expect(base.entryPlan).toBeUndefined();
  });
  it("эталон 15/15/70 (20 млн ₽, H=5): auto_peak > auto_balanced > lump_sum", () => {
    const lump = simulateSandboxPortfolio(portfolioInput("lump_sum"));
    const balanced = simulateSandboxPortfolio(portfolioInput("auto_balanced"));
    const peak = simulateSandboxPortfolio(portfolioInput("auto_peak"));
    const split = simulateSandboxPortfolio(portfolioInput("split_50_50"));
    const dca = simulateSandboxPortfolio(portfolioInput("dca_4q"));
    expect(peak.netFinalRub).toBeGreaterThan(balanced.netFinalRub);
    expect(balanced.netFinalRub).toBeGreaterThan(lump.netFinalRub);
    expect(split.netFinalRub).toBeGreaterThan(lump.netFinalRub);
    const deltaNet = balanced.netFinalRub - lump.netFinalRub;
    expect(deltaNet).toBeGreaterThanOrEqual(1_700_000);
    expect(deltaNet).toBeLessThanOrEqual(2_000_000);
    const deltaCagr = balanced.nominalCagrNetPercent - lump.nominalCagrNetPercent;
    expect(deltaCagr).toBeGreaterThanOrEqual(0.9);
    expect(deltaCagr).toBeLessThanOrEqual(1.1);
    expect(dca.netFinalRub).toBeGreaterThan(0);
  });
  it("тождество netFinalRub === grossFinalRub − totalTaxRub (±1 ₽): 5 режимов × 3 reinvestMode", () => {
    const modes: SandboxEntryMode[] = ["lump_sum", "auto_balanced", "auto_peak", "split_50_50", "dca_4q"];
    for (const entryMode of modes) {
      for (const reinvestMode of ["fdm_curve", "target_roll", "none"] as const) {
        const res = simulateSandboxPortfolio({ ...portfolioInput(entryMode), reinvestMode });
        expect(res.netFinalRub).toBeGreaterThan(0);
        expect(Math.abs(res.netFinalRub - (res.grossFinalRub - res.totalTaxRub))).toBeLessThanOrEqual(1);
      }
    }
  });
  it("падающая кривая 14→10→8→7: lump_sum > split_50_50/dca_4q, auto_balanced = lump_sum", () => {
    const falling = macro([{ months: 12, ratePercent: 10 }, { months: 36, ratePercent: 8 }, { months: 60, ratePercent: 7 }]);
    const lump = simulateSandboxPortfolio(portfolioInput("lump_sum", falling));
    const balanced = simulateSandboxPortfolio(portfolioInput("auto_balanced", falling));
    const split = simulateSandboxPortfolio(portfolioInput("split_50_50", falling));
    const dca = simulateSandboxPortfolio(portfolioInput("dca_4q", falling));
    expect(lump.netFinalRub).toBeGreaterThan(split.netFinalRub);
    expect(lump.netFinalRub).toBeGreaterThan(dca.netFinalRub);
    expect(balanced.netFinalRub).toBe(lump.netFinalRub);
  });
  it("initialLots/initialQuantity и entryPlan (stagedSecids, parkedAtStartRub, schedule)", () => {
    const res = simulateSandboxPortfolio(portfolioInput("auto_balanced"));
    const plan = res.entryPlan as SandboxEntryPlanSummary;
    expect(plan.mode).toBe("auto_balanced");
    expect(plan.peakMonths).toBe(12);
    expect(plan.deltaPeakPp).toBeCloseTo(3, 2);
    expect(plan.stagedSecids).toEqual(["SU26254RMFS1"]);
    expect(plan.parkedAtStartRub).toBeGreaterThan(0);
    const ofzRow = res.rows.find((r) => r.secid === "SU26254RMFS1")!;
    expect(ofzRow.initialQuantity).toBeLessThan(ofzRow.quantity);
    expect(ofzRow.initialLots).toBeLessThan(ofzRow.lots);
    expect(plan.schedule.filter((s) => s.secid === "SU26254RMFS1")).toHaveLength(3);
    expect(plan.schedule.every((s) => s.offsetMonths >= 0 && s.executed)).toBe(true);
    const lumpRow = simulateSandboxPortfolio(portfolioInput("lump_sum")).rows.find((r) => r.secid === "SU26254RMFS1")!;
    expect(lumpRow.initialLots).toBe(lumpRow.lots);
    expect(lumpRow.initialQuantity).toBe(lumpRow.quantity);
  });
  it("строка с весом 0% не попадает в entrySchedule", () => {
    const res = simulateSandboxPortfolio(makeInput({
      entryMode: "auto_balanced",
      rows: [{ secid: "SU26254RMFS1", weightPercent: 100, account: "iis3" }, { secid: "LQDT", weightPercent: 0, account: "iis3" }],
      specs: { SU26254RMFS1: ofz26254(), LQDT: lqdt() },
    }));
    expect(res.entryPlan?.schedule.some((s) => s.secid === "LQDT")).toBe(false);
  });
});
describe("sandbox-entry-plan: налоги", () => {
  const peak30 = macro([{ months: 12, ratePercent: 15 }, { months: 30, ratePercent: 18 }, { months: 36, ratePercent: 14 }]);
  it("БС + ЛДВ по траншам: H=5, пик 30м → t=0 ЛДВ, t=30м (2.5 г.) без ЛДВ", () => {
    const res = simulateSandboxPortfolio(bondInput("auto_balanced", "bs", peak30));
    const gains = bondFlow("auto_balanced", "bs", peak30).trancheCapitalGains!;
    expect(gains).toHaveLength(3);
    expect(gains[0]!.heldYears).toBeCloseTo(5, 2);
    expect(gains[2]!.heldYears).toBeCloseTo(2.5, 2);
    expect(gains[0]!.heldYears).toBeGreaterThanOrEqual(3);
    expect(gains[2]!.heldYears).toBeLessThan(3);
    const totalGain = gains.reduce((s, tr) => s + tr.capitalGainRub, 0);
    const last = res.yearlyLedger[res.yearlyLedger.length - 1]!;
    expect(last.ldvDeductionUsedRub).toBeGreaterThan(0);
    expect(last.ldvDeductionUsedRub).toBeLessThan(totalGain);
    expect(last.redemptionsAndSalesGainBsRub).toBeCloseTo(totalGain, 0);
  });
  it("БС + буфер: buffer_gain в annualBase года перекладки, без двойного налога", () => {
    const res = simulateSandboxPortfolio(bondInput("auto_balanced", "bs", macro()));
    const flow = bondFlow("auto_balanced", "bs", macro());
    expect(flow.bufferGainRub).toBeGreaterThan(0);
    const trancheSum = flow.trancheCapitalGains!.reduce((s, tr) => s + tr.capitalGainRub, 0);
    expect(flow.capitalGainRub).toBeCloseTo(trancheSum, 4);
    expect(flow.terminalProceedsGrossRub - flow.investedRub).toBeCloseTo(flow.capitalGainRub + flow.bufferGainRub!, 2);
    const first = res.yearlyLedger[0]!;
    const couponsY1 = flow.events.filter((e) => e.kind === "coupon" && e.yearIndex === 1).reduce((s, e) => s + e.amountRub, 0);
    expect(first.redemptionsAndSalesGainBsRub).toBeCloseTo(flow.bufferGainRub!, 2);
    expect(first.taxableBaseRub).toBeCloseTo(couponsY1 + flow.bufferGainRub!, 2);
    const last = res.yearlyLedger[res.yearlyLedger.length - 1]!;
    expect(last.redemptionsAndSalesGainBsRub).toBeCloseTo(trancheSum, 0);
  });
  it("ИИС-3: bufferGainRub в iisTotalProfit (30 млн) и облагается при досрочном закрытии H=3", () => {
    const flow = bondFlow("auto_balanced", "iis3", macro());
    const nearLimit = { ...flow, couponsAndDivsGrossRub: 0, events: [], capitalGainRub: 29_000_000, bufferGainRub: 2_000_000 };
    const withBuf = runTaxLedger([nearLimit], AS_OF, 5, 2026, "fdm_curve", "2026_13_15", macro());
    expect(withBuf.warningsRu.some((w) => w.includes("30 млн"))).toBe(true);
    const withoutBuf = runTaxLedger([{ ...nearLimit, bufferGainRub: 0 }], AS_OF, 5, 2026, "fdm_curve", "2026_13_15", macro());
    expect(withoutBuf.warningsRu.some((w) => w.includes("30 млн"))).toBe(false);
    const early = simulateSandboxPortfolio(bondInput("auto_balanced", "iis3", macro(), { horizonYears: 3 }));
    const earlyFlow = bondFlow("auto_balanced", "iis3", macro(), 3);
    expect(early.iisTermStatus.iisExempt).toBe(false);
    expect(early.warningsRu.some((w) => w.includes("Досрочное закрытие ИИС-3"))).toBe(true);
    expect(early.totalTaxRub).toBeGreaterThan(0);
    const taxWith = runTaxLedger([earlyFlow], AS_OF, 3, 2026, "fdm_curve", "2026_13_15", macro());
    const taxWithout = runTaxLedger([{ ...earlyFlow, bufferGainRub: 0 }], AS_OF, 3, 2026, "fdm_curve", "2026_13_15", macro());
    expect(taxWith.totalTaxRub).toBeGreaterThan(taxWithout.totalTaxRub);
  });
  it("reinvestMode none + БС: XIRR конечен и учитывает отток НДФЛ на entryDate", () => {
    const res = simulateSandboxPortfolio(bondInput("auto_balanced", "bs", macro(), { reinvestMode: "none" }));
    expect(res.xirrNetPercent).not.toBeNull();
    expect(Number.isFinite(res.xirrNetPercent ?? Number.NaN)).toBe(true);
    const flow = bondFlow("auto_balanced", "bs", macro(), 5, "none");
    const ledgerOut = runTaxLedger([flow], AS_OF, 5, 2026, "none", "2026_13_15", macro());
    const entryDates = new Set(flow.entrySchedule!.filter((s) => s.offsetMonths > 0).map((s) => s.entryDate));
    expect(ledgerOut.netCashOutputs.some((e) => e.amountRub < 0 && entryDates.has(e.date))).toBe(true);
  });
});
