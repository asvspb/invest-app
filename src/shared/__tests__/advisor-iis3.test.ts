import { describe, expect, it } from "vitest";
import { addYearsIso } from "@shared/bond-dates";
import { addDaysIso } from "@shared/sandbox-instrument-flows";
import { priceBondByYield } from "@shared/bond-xirr";
import {
  DEFAULT_IIS3_PORTFOLIOS,
  DEFAULT_IIS3_SCENARIO_CONFIG,
  type Iis3ScenarioConfig,
  IIS3_GOLD_ETF_ALTERNATIVES,
  type Iis3InstrumentInput,
  type Iis3Leg,
  type Iis3Portfolio,
  type Iis3Scenario,
} from "@shared/advisor-iis3-types";
import {
  buildScenarioGrid,
  calcFxBondQty,
  resolveCoupons,
  simulateFxBondLeg,
  simulateGrowthAssetLeg,
  simulateLeg,
  simulateRubBondLeg,
} from "@shared/advisor-iis3-engine";
import { FLOATER_DM_STRESS_PP, floaterExitPricePercent } from "@shared/floater-model";
import { simulateFloaterLeg } from "@shared/advisor-iis3-floater";
import {
  buildEqualLadderPreset,
  calcIis3ScenarioTax,
  checkIis3Eligibility,
  evaluateIis3Comparison,
} from "@shared/advisor-iis3-compare";

const BUY_DATE = "2026-12-17";
const MLN = 1_000_000;
const END_DATE = addYearsIso(BUY_DATE, 5);
const config = DEFAULT_IIS3_SCENARIO_CONFIG;

function portfolioById(id: string): Iis3Portfolio {
  const found = DEFAULT_IIS3_PORTFOLIOS.find((p) => p.id === id);
  if (!found) throw new Error(`portfolio ${id} missing`);
  return found;
}

function outcomeNet(evaluation: { outcomes: Array<{ scenarioId: string; netTerminalRub: number; tax: { taxRub: number } }> }, id: string): number {
  const found = evaluation.outcomes.find((o) => o.scenarioId === id);
  if (!found) throw new Error(`outcome ${id} missing`);
  return found.netTerminalRub;
}

function baseBond(overrides: Partial<Iis3InstrumentInput> = {}): Iis3InstrumentInput {
  return {
    id: "TEST", name: "Тест", kind: "rub_bond", currency: "RUB",
    faceValue: 1000, pricePercent: 100, accruedIntRub: 0,
    couponPercent: 10, couponPeriodDays: 182, matDate: null,
    ...overrides,
  };
}

describe("advisor-iis3: расчёт ядра", () => {
  it("1. Тождество YTM: ЦБ 16% и выход по 16% дают CAGR 16%", () => {
    const mat = addYearsIso(BUY_DATE, 7);
    const base = baseBond({ matDate: mat });
    const coupons = resolveCoupons(base, BUY_DATE);
    const dirtyPv = priceBondByYield(coupons, 1000, BUY_DATE, 16, mat);
    const leg: Iis3Leg = { ...base, pricePercent: dirtyPv / 10, amountRub: 10 * MLN };
    const scenario: Iis3Scenario = {
      id: "t", labelRu: "t", cbrRatePct: 16, spreadPp: 0, exitYtmPct: 16, isStress: false, isLowRate: false,
    };
    const terminal = simulateRubBondLeg(leg, BUY_DATE, END_DATE, scenario);
    const days = (Date.parse(END_DATE) - Date.parse(BUY_DATE)) / 86_400_000;
    const cagrPct = (Math.pow(terminal / leg.amountRub, 365 / days) - 1) * 100;
    expect(Math.abs(cagrPct - 16)).toBeLessThan(1e-4);
  });

  it("2. Golden 10/10 (26243+26218): сценарии и НДФЛ=0", () => {
    const result = evaluateIis3Comparison(DEFAULT_IIS3_PORTFOLIOS, config, BUY_DATE);
    expect(result.scenarios.length).toBe(9);
    expect(result.scenarios.filter((s) => s.isStress).length).toBe(1);
    const ev = result.evaluations.find((e) => e.portfolioId === "p_10_10");
    if (!ev) throw new Error("p_10_10 missing");
    expect(Math.abs(outcomeNet(ev, "low_0") / MLN - 45.33)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(outcomeNet(ev, "high_0") / MLN - 43.9)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(outcomeNet(ev, "high_3") / MLN - 42.73)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(outcomeNet(ev, "curve_decouple") / MLN - 39.54)).toBeLessThanOrEqual(0.1);
    const low = ev.outcomes.find((o) => o.scenarioId === "low_0");
    if (!low) throw new Error("low_0 missing");
    expect(low.cagrPct).toBeCloseTo(17.78, 1);
    expect(low.tax.taxRub).toBe(0);
  });

  it("3. Golden 17/3 (26243+26242): сценарии и стресс", () => {
    const result = evaluateIis3Comparison(DEFAULT_IIS3_PORTFOLIOS, config, BUY_DATE);
    const ev = result.evaluations.find((e) => e.portfolioId === "p_17_3");
    if (!ev) throw new Error("p_17_3 missing");
    expect(Math.abs(outcomeNet(ev, "low_0") / MLN - 48.88)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(outcomeNet(ev, "high_0") / MLN - 44.24)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(outcomeNet(ev, "curve_decouple") / MLN - 39.05)).toBeLessThanOrEqual(0.1);
  });

  it("4. Ранжирование: 10/10 — maximin и minSpread, 17/3 — maxAverage", () => {
    const result = evaluateIis3Comparison(DEFAULT_IIS3_PORTFOLIOS, config, BUY_DATE);
    expect(result.ranking.maximinId).toBe("p_10_10");
    expect(result.ranking.minSpreadId).toBe("p_10_10");
    expect(result.ranking.maxAverageId).toBe("p_17_3");
  });

  it("5. includeStressInStats=false: worst 17/3 растёт до 18/21, стресс остаётся в outcomes", () => {
    const noStress = { ...config, includeStressInStats: false };
    const result = evaluateIis3Comparison([portfolioById("p_17_3")], noStress, BUY_DATE);
    const ev = result.evaluations[0];
    if (!ev) throw new Error("evaluation missing");
    expect(ev.outcomes.some((o) => o.isStress)).toBe(true);
    expect(Math.abs(ev.stats.worstNetRub / MLN - 42.24)).toBeLessThanOrEqual(0.1);
    expect(ev.stats.worstScenarioId).toBe("high_3");
  });

  it("6. Золото: 18,72%/год, 10 млн → ≈23,58 млн; TER снижает итог", () => {
    const leg: Iis3Leg = { ...baseBond({ id: "GOLD", name: "ВИМ Золото", kind: "gold_etf" }), amountRub: 10 * MLN, terPercent: 0 };
    const terminal = simulateGrowthAssetLeg(leg, 5, config.macro);
    const rPct = (Math.pow(terminal / leg.amountRub, 1 / 5) - 1) * 100;
    expect(rPct).toBeCloseTo(18.72, 2);
    expect(Math.abs(terminal / MLN - 23.58)).toBeLessThanOrEqual(0.05);
    const withTer = simulateGrowthAssetLeg({ ...leg, terPercent: 0.66 }, 5, config.macro);
    expect(withTer).toBeLessThan(terminal);
  });

  it("7. Допустимость ИИС-3: спот — ошибка и замена на GOLD; БПИФ золота — без ошибок", () => {
    const spot: Iis3Leg = { ...baseBond({ id: "GLDRUB_TOM", name: "Золото спот", kind: "gold_spot" }), amountRub: MLN };
    const res = checkIis3Eligibility([spot]);
    expect(res.errors.some((e) => e.severity === "error" && e.suggestedReplacement?.secid === "GOLD")).toBe(true);
    const fxSpot: Iis3Leg = { ...spot, id: "USDRUB_TOM", kind: "fx_spot", currency: "USD" };
    expect(checkIis3Eligibility([fxSpot]).isEligible).toBe(false);
    for (const alt of IIS3_GOLD_ETF_ALTERNATIVES) {
      const etf: Iis3Leg = { ...spot, id: alt.secid, name: alt.nameRu, kind: "gold_etf", terPercent: alt.terPercent };
      expect(checkIis3Eligibility([etf]).errors.length).toBe(0);
    }
  });

  it("8. CNY-облигация (НорНик1P11): НКД в ₽, qty ≈ 758, ЦБ 18% выше ЦБ 8%", () => {
    const cny: Iis3Leg = {
      ...baseBond({
        id: "RU000A10BU23", name: "НорНик1P11", kind: "fx_bond", currency: "CNY",
        faceValue: 1000, pricePercent: 101.22, accruedIntRub: 17.51,
        couponPercent: 8.6, couponPeriodDays: 30, matDate: "2030-05-25",
        offerDate: "2028-11-09", currentYtmPercent: null,
      }),
      amountRub: 10 * MLN,
    };
    const qty = calcFxBondQty(cny, config.macro);
    expect(qty).toBeGreaterThan(758);
    expect(qty).toBeLessThan(760);
    const low: Iis3Scenario = { id: "cny_low", labelRu: "", cbrRatePct: 8, spreadPp: 0, exitYtmPct: 8, isStress: false, isLowRate: true };
    const high: Iis3Scenario = { ...low, id: "cny_high", cbrRatePct: 18, exitYtmPct: 18, isLowRate: false };
    const lowTerm = simulateFxBondLeg(cny, BUY_DATE, END_DATE, low, config.macro);
    const highTerm = simulateFxBondLeg(cny, BUY_DATE, END_DATE, high, config.macro);
    expect(Number.isFinite(lowTerm) && Number.isFinite(highTerm)).toBe(true);
    expect(highTerm).toBeGreaterThan(lowTerm);
  });

  it("9. Налоги ИИС-3: 0 / превышение 30 млн / досрочное закрытие", () => {
    const cfg = { ...config, capitalRub: 20 * MLN, horizonYears: 5, iisOpenYear: 2026 };
    const t1 = calcIis3ScenarioTax(20 * MLN, 45 * MLN, cfg);
    expect(t1.taxRub).toBe(0);
    expect(t1.savedByContributionDeductionRub).toBe(260_000);
    const t2 = calcIis3ScenarioTax(25 * MLN, 60 * MLN, { ...cfg, capitalRub: 25 * MLN });
    expect(t2.profitRub).toBe(35 * MLN);
    expect(t2.capExceeded).toBe(true);
    expect(t2.taxRub).toBeGreaterThan(0);
    expect(t2.taxRub).toBeLessThan(35 * MLN * 0.22);
    const t3 = calcIis3ScenarioTax(20 * MLN, 45 * MLN, { ...cfg, horizonYears: 4 });
    expect(t3.iisExempt).toBe(false);
    expect(t3.taxRub).toBeGreaterThan(0);
    expect(t3.savedByContributionDeductionRub).toBe(0);
    expect(t3.warningRu ?? "").toContain("2031");
  });

  it("10. Лестница ОФЗ и краевые входы без NaN/Infinity", () => {
    const candidates: Iis3InstrumentInput[] = DEFAULT_IIS3_PORTFOLIOS.flatMap((p) => p.legs);
    const preset = buildEqualLadderPreset(candidates, 20 * MLN, 5, BUY_DATE);
    expect(preset.legs.length).toBeGreaterThanOrEqual(2);
    expect(preset.legs.length).toBeLessThanOrEqual(5);
    const sum = preset.legs.reduce((acc, leg) => acc + leg.amountRub, 0);
    expect(Math.abs(sum - 20 * MLN)).toBeLessThan(1e-6);
    expect(buildEqualLadderPreset([], 20 * MLN, 5, BUY_DATE).legs).toEqual([]);
    const first = candidates[0];
    if (!first) throw new Error("candidates missing");
    const zero = buildEqualLadderPreset([{ ...first, pricePercent: 0 }], 20 * MLN, 5, BUY_DATE);
    expect(zero.legs).toEqual([]);
    const grid = buildScenarioGrid(config);
    for (const s of grid) expect(Number.isFinite(s.exitYtmPct)).toBe(true);
  });
});

describe("advisor-iis3: ОФЗ-ПК (флоатер)", () => {
  const SHORT_MAT = addDaysIso(BUY_DATE, 1820);
  const LONG_MAT = "2043-12-09";
  const scenario = (id: string, cbrRatePct: number, exitYtmPct = cbrRatePct): Iis3Scenario => ({
    id, labelRu: id, cbrRatePct, spreadPp: exitYtmPct - cbrRatePct, exitYtmPct, isStress: false, isLowRate: false,
  });
  const floater = (overrides: Partial<Iis3Leg> = {}): Iis3Leg => ({
    id: "SU29032RMFS8", name: "ОФЗ 29032", kind: "rub_bond", currency: "RUB",
    faceValue: 1000, pricePercent: 100, accruedIntRub: 0, couponPercent: 0, couponPeriodDays: 91,
    matDate: SHORT_MAT, coupons: [], hasUnknownCoupons: true, couponModel: "floating", amountRub: 1,
    ...overrides,
  });
  const terminal = (leg: Iis3Leg, sc: Iis3Scenario, basisPp?: number): number =>
    simulateFloaterLeg(leg, BUY_DATE, END_DATE, sc, basisPp);

  it.each([
    [14, 1.97333, 1.96293],
    [8, 1.48348, 1.47444],
    [18, 2.37269, 2.36128],
  ])("I1–I3. КС %s: валовый терминал на 1 ₽ (basis 0 / basis 0,15)", (cbr, withBasis0, withBasis015) => {
    const sc = scenario("t", cbr);
    expect(terminal(floater(), sc, 0)).toBeCloseTo(withBasis0, 4);
    const viaFloater = terminal(floater(), sc);
    expect(viaFloater).toBeCloseTo(withBasis015, 4);
    // Через общий диспетчер — та же величина.
    expect(simulateLeg(floater(), BUY_DATE, END_DATE, sc, config)).toBe(viaFloater);
  });

  it("I4. exitYtm сценария не влияет на флоатер; фиксированная ОФЗ — меняется", () => {
    const long = floater({ matDate: LONG_MAT, pricePercent: 92.6 });
    expect(terminal(long, scenario("high_0", 18, 18))).toBe(terminal(long, scenario("high_3", 18, 21)));
    const fixed: Iis3Leg = { ...baseBond({ id: "SU26243RMFS4", matDate: "2038-05-19", couponPercent: 9.8 }), amountRub: 1 };
    expect(simulateRubBondLeg(fixed, BUY_DATE, END_DATE, scenario("h0", 18, 18)))
      .not.toBe(simulateRubBondLeg(fixed, BUY_DATE, END_DATE, scenario("h3", 18, 21)));
  });

  it("I5. curve_decouple: exitYtm не влияет; длинный флоатер теряет цену шока маржи", () => {
    const low = scenario("low_0", 8);
    const stress = { ...scenario("curve_decouple", 8, 18), isStress: true };
    // Погашение внутри горизонта — шока нет.
    expect(terminal(floater(), stress)).toBe(terminal(floater(), low));
    const long = floater({ matDate: LONG_MAT, pricePercent: 100 });
    const exitPct = floaterExitPricePercent(
      { faceValue: 1000, matDate: LONG_MAT, periodDays: 91, nextCouponDate: null, knownCouponDates: [],
        accruedKnown: 0, pricePercent: 100 },
      BUY_DATE, END_DATE, 0.0785, FLOATER_DM_STRESS_PP,
    );
    expect(Math.abs(exitPct - 84.38)).toBeLessThanOrEqual(0.06);
    expect(terminal(long, stress) - terminal(long, low)).toBeCloseTo(exitPct / 100 - 1, 10);
    const discounted = floater({ matDate: LONG_MAT, pricePercent: 92.6 });
    const exitDiscount = floaterExitPricePercent(
      { faceValue: 1000, matDate: LONG_MAT, periodDays: 91, nextCouponDate: null, knownCouponDates: [],
        accruedKnown: 0, pricePercent: 92.6 },
      BUY_DATE, END_DATE, 0.0785, FLOATER_DM_STRESS_PP,
    );
    expect(Math.abs(exitDiscount - 78.28)).toBeLessThanOrEqual(0.06);
    // В обычной сетке выход = 100 − DM·A (F5: 93,89 при КС 8), в стрессе — 78,28.
    const exitLow = floaterExitPricePercent(
      { faceValue: 1000, matDate: LONG_MAT, periodDays: 91, nextCouponDate: null, knownCouponDates: [],
        accruedKnown: 0, pricePercent: 92.6 },
      BUY_DATE, END_DATE, 0.0785,
    );
    expect(terminal(discounted, stress) - terminal(discounted, low))
      .toBeCloseTo((1000 / 926) * (exitDiscount - exitLow) / 100, 10);
  });

  it("I6. пресет «Лестница ОФЗ»: флоатер не становится ступенью", () => {
    const candidates = DEFAULT_IIS3_PORTFOLIOS.flatMap((p) => p.legs);
    const fixed: Iis3InstrumentInput[] = candidates.map((leg) => {
      const { amountRub: _amount, ...inst } = leg;
      return inst;
    });
    const withFloater = [...fixed, { ...floater(), id: "SU29032RMFS8", matDate: "2028-06-07" }];
    const preset = buildEqualLadderPreset(withFloater, 20 * MLN, 5, BUY_DATE);
    expect(preset.legs.some((leg) => leg.couponModel === "floating")).toBe(false);
    expect(buildEqualLadderPreset(fixed, 20 * MLN, 5, BUY_DATE)).toEqual(
      buildEqualLadderPreset(candidates, 20 * MLN, 5, BUY_DATE),
    );
  });

  it("I7. leg без couponModel считается как раньше (фиксированный купон)", () => {
    const sc = scenario("t", 14);
    const legacy: Iis3Leg = { ...baseBond({ id: "SU26243RMFS4", matDate: "2038-05-19", couponPercent: 9.8 }), amountRub: 1 };
    const { couponModel: _omitted, ...withoutField } = { ...legacy, couponModel: "floating" as const };
    expect(withoutField).not.toHaveProperty("couponModel");
    expect(simulateLeg(withoutField, BUY_DATE, END_DATE, sc, config))
      .toBe(simulateRubBondLeg(legacy, BUY_DATE, END_DATE, sc));
    expect(simulateLeg({ ...legacy, couponModel: "fixed" }, BUY_DATE, END_DATE, sc, config))
      .toBe(simulateRubBondLeg(legacy, BUY_DATE, END_DATE, sc));
    // matDate неизвестен — модель не применяется.
    expect(simulateLeg({ ...floater(), matDate: null }, BUY_DATE, END_DATE, sc, config))
      .toBe(simulateRubBondLeg({ ...floater(), matDate: null }, BUY_DATE, END_DATE, sc));
  });

  it("Матрица: состав только из флоатера даёт одинаковый итог во всех выходных YTM одной КС", () => {
    const portfolios = [{ id: "flt", name: "Флоатер", legs: [floater({ amountRub: MLN })] }];
    const cfg: Iis3ScenarioConfig = { ...config, capitalRub: MLN };
    const ev = evaluateIis3Comparison(portfolios, cfg, BUY_DATE).evaluations[0];
    if (!ev) throw new Error("evaluation missing");
    const net = (id: string): number => ev.outcomes.find((o) => o.scenarioId === id)?.netTerminalRub ?? 0;
    expect(net("high_0")).toBe(net("high_1"));
    expect(net("low_0")).toBe(net("low_3"));
  });
});
