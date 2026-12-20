import { describe, expect, it } from "vitest";
import { addDaysIso } from "../sandbox-instrument-flows";
import { resolveSandboxKeyRateCurve, type KeyRateForecastPoint } from "../key-rate-curve";
import {
  ADAPTIVE_MIN_ADVANTAGE_RATIO,
  buildAdaptiveCandidateMonths,
  evaluateEntryMonthValue,
  resolveAdaptiveEntryPlan,
  resolveRowEntryTranches,
  type AdaptiveEntryParams,
} from "../sandbox-adaptive-entry";
import type {
  SandboxAccount,
  SandboxMacroConfig,
  SandboxReinvestMode,
  SandboxSecuritySpec,
} from "../sandbox-types";

const AS_OF = "2026-12-20";

function makeCoupons(startIso: string, matYears: number, value = 45): SandboxSecuritySpec["couponsNative"] {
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
    ytmPercent: 16,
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

function makeMacro(spot: number, points: readonly KeyRateForecastPoint[]): SandboxMacroConfig {
  return {
    preset: "hist_10y",
    spotUsdRub: 90,
    spotGoldRubPerGram: 8000,
    spotKeyRatePercent: spot,
    terminalKeyRatePercent: points[points.length - 1]?.ratePercent ?? spot,
    rateHalfLifeYears: 1.5,
    keyRatePoints: points,
    inflationRubPercent: 5,
  };
}

function makeParams(
  spot: number,
  points: readonly KeyRateForecastPoint[],
  opts: {
    spec?: SandboxSecuritySpec;
    account?: SandboxAccount;
    horizonYears?: number;
    reinvestMode?: SandboxReinvestMode;
  } = {},
): AdaptiveEntryParams {
  const macro = makeMacro(spot, points);
  return {
    spec: opts.spec ?? makeBondSpec(),
    account: opts.account ?? "iis3",
    asOfDate: AS_OF,
    horizonYears: opts.horizonYears ?? 5,
    macro,
    curve: resolveSandboxKeyRateCurve(macro),
    reinvestMode: opts.reinvestMode ?? "fdm_curve",
  };
}

describe("sandbox-adaptive-entry", () => {
  it("падающая кривая (16 → 12 → 9 → 8%): выбирает вход сразу (m* = 0)", () => {
    const params = makeParams(16, [
      { months: 6, ratePercent: 12 },
      { months: 18, ratePercent: 9 },
      { months: 36, ratePercent: 8 },
    ]);
    const plan = resolveAdaptiveEntryPlan(params);
    expect(plan.chosenMonths).toEqual([0]);
    expect(plan.tranches).toEqual([{ offsetMonths: 0, share: 1 }]);
    expect(plan.reasonCode).toBe("lump_sum_optimal");
  });

  it("медленный рост (14 → 14.8 → 15.2 → 14%): не проигрывает lump_sum", () => {
    const params = makeParams(14, [
      { months: 12, ratePercent: 14.8 },
      { months: 24, ratePercent: 15.2 },
      { months: 36, ratePercent: 14 },
    ]);
    const plan = resolveAdaptiveEntryPlan(params);
    const v0 = evaluateEntryMonthValue(0, params);
    const vBest = evaluateEntryMonthValue(plan.chosenMonths[0]!, params);
    expect(vBest).toBeGreaterThanOrEqual(v0);
  });

  it("резкий горб (14 → 22% за 6 мес. → 10% к 24 мес.): ждёт около пика и выигрывает", () => {
    const params = makeParams(14, [
      { months: 6, ratePercent: 22 },
      { months: 24, ratePercent: 10 },
      { months: 36, ratePercent: 10 },
    ], { spec: makeBondSpec({ ytmPercent: 14 }) });
    const plan = resolveAdaptiveEntryPlan(params);
    expect(plan.reasonCode).toBe("wait_for_optimal_entry");
    expect(plan.chosenMonths[0]!).toBeGreaterThanOrEqual(4);
    expect(plan.chosenMonths[0]!).toBeLessThanOrEqual(8);
    expect(plan.advantagePercent).toBeGreaterThanOrEqual(ADAPTIVE_MIN_ADVANTAGE_RATIO * 100);
    expect(evaluateEntryMonthValue(plan.chosenMonths[0]!, params)).toBeGreaterThan(
      evaluateEntryMonthValue(0, params),
    );
  });

  it("плато + снижение (14 → 20% за 6 мес. → 20% до 24 мес. → 12% к 36 мес.): V(m*) >= V(0)", () => {
    const params = makeParams(14, [
      { months: 6, ratePercent: 20 },
      { months: 24, ratePercent: 20 },
      { months: 36, ratePercent: 12 },
    ], { spec: makeBondSpec({ ytmPercent: 14 }) });
    const plan = resolveAdaptiveEntryPlan(params);
    expect(evaluateEntryMonthValue(plan.chosenMonths[0]!, params)).toBeGreaterThanOrEqual(
      evaluateEntryMonthValue(0, params),
    );
  });

  it("двугорбая кривая: сравнивает оба пика и выбирает глобальный оптимум >= V(0)", () => {
    const params = makeParams(14, [
      { months: 6, ratePercent: 20 },
      { months: 15, ratePercent: 16 },
      { months: 27, ratePercent: 22 },
      { months: 36, ratePercent: 12 },
    ], { spec: makeBondSpec({ ytmPercent: 14 }) });
    const plan = resolveAdaptiveEntryPlan(params);
    const vBest = evaluateEntryMonthValue(plan.chosenMonths[0]!, params);
    expect(vBest).toBeGreaterThanOrEqual(evaluateEntryMonthValue(0, params));
    expect(vBest).toBeGreaterThanOrEqual(evaluateEntryMonthValue(6, params));
    expect(vBest).toBeGreaterThanOrEqual(evaluateEntryMonthValue(27, params));
  });

  it("V-образная кривая (16 → 10% к 9 мес. → 22% к 24 мес. → 14% к 36 мес.): не хуже lump_sum", () => {
    const params = makeParams(16, [
      { months: 9, ratePercent: 10 },
      { months: 24, ratePercent: 22 },
      { months: 36, ratePercent: 14 },
    ], { spec: makeBondSpec({ ytmPercent: 16 }) });
    const plan = resolveAdaptiveEntryPlan(params);
    expect(evaluateEntryMonthValue(plan.chosenMonths[0]!, params)).toBeGreaterThanOrEqual(
      evaluateEntryMonthValue(0, params),
    );
  });

  it("плоская кривая с расхождением живой цены и priceBondByYield: выбирает m* = 0", () => {
    const spec = makeBondSpec({
      ytmPercent: 16.2,
      cleanPriceRub: 790,
      dirtyLotCostRub: 810,
    });
    const params = makeParams(16, [
      { months: 12, ratePercent: 16 },
      { months: 24, ratePercent: 16 },
      { months: 36, ratePercent: 16 },
    ], { spec });
    const plan = resolveAdaptiveEntryPlan(params);
    expect(plan.chosenMonths).toEqual([0]);
    expect(plan.reasonCode).toBe("lump_sum_optimal");
  });

  it("короткая бумага (< 2 лет до погашения): не кандидат → lump_sum", () => {
    const spec = makeBondSpec({
      matDate: addDaysIso(AS_OF, 400),
      couponsNative: makeCoupons(AS_OF, 1, 45),
    });
    const params = makeParams(14, [
      { months: 6, ratePercent: 22 },
      { months: 12, ratePercent: 10 },
    ], { spec });
    const plan = resolveAdaptiveEntryPlan(params);
    expect(plan.chosenMonths).toEqual([0]);
    expect(plan.reasonCode).toBe("lump_sum_optimal");
  });

  it("БС vs ИИС-3: на БС налоговый драг и граница ЛДВ 3 года учтены в сетке M", () => {
    const points: KeyRateForecastPoint[] = [
      { months: 12, ratePercent: 21 },
      { months: 24, ratePercent: 14 },
      { months: 36, ratePercent: 12 },
    ];
    const spec = makeBondSpec({ ytmPercent: 14, ldvEligible: true });
    const iis3 = makeParams(14, points, { spec, account: "iis3", horizonYears: 5 });
    const bs = makeParams(14, points, { spec, account: "bs", horizonYears: 5 });

    const bsGrid = buildAdaptiveCandidateMonths(bs.curve, 5, "bs", true);
    expect(bsGrid).toContain(24); // mLdv = floor((5 - 3) * 12) = 24
    expect(evaluateEntryMonthValue(12, bs)).toBeLessThan(evaluateEntryMonthValue(12, iis3));
    expect(resolveAdaptiveEntryPlan(bs).chosenMonths[0]!).toBeGreaterThanOrEqual(0);
  });

  it("property-style инвариант: V(chosen) >= V(0) на 20+ кривых и H ∈ {2, 3, 5, 7}", () => {
    const curves: Array<[number, KeyRateForecastPoint[]]> = [
      [16, [{ months: 12, ratePercent: 12 }, { months: 24, ratePercent: 10 }]],
      [14, [{ months: 6, ratePercent: 18 }, { months: 18, ratePercent: 12 }]],
      [14, [{ months: 6, ratePercent: 22 }, { months: 24, ratePercent: 10 }]],
      [14, [{ months: 12, ratePercent: 20 }, { months: 36, ratePercent: 11 }]],
      [12, [{ months: 6, ratePercent: 16 }, { months: 18, ratePercent: 20 }]],
      [18, [{ months: 6, ratePercent: 14 }, { months: 18, ratePercent: 22 }]],
      [20, [{ months: 12, ratePercent: 15 }, { months: 36, ratePercent: 8 }]],
      [15, [{ months: 12, ratePercent: 15 }, { months: 36, ratePercent: 15 }]],
      [14, [{ months: 3, ratePercent: 19 }, { months: 12, ratePercent: 13 }]],
      [14, [{ months: 9, ratePercent: 21 }, { months: 21, ratePercent: 12 }]],
      [14, [{ months: 6, ratePercent: 15 }, { months: 18, ratePercent: 16 }]],
      [16, [{ months: 6, ratePercent: 10 }, { months: 24, ratePercent: 22 }]],
      [13, [{ months: 6, ratePercent: 19 }, { months: 18, ratePercent: 19 }, { months: 30, ratePercent: 11 }]],
      [17, [{ months: 12, ratePercent: 12 }, { months: 24, ratePercent: 18 }, { months: 36, ratePercent: 10 }]],
      [10, [{ months: 12, ratePercent: 14 }, { months: 24, ratePercent: 18 }, { months: 36, ratePercent: 18 }]],
      [21, [{ months: 6, ratePercent: 21 }, { months: 18, ratePercent: 14 }, { months: 36, ratePercent: 9 }]],
      [14, [{ months: 6, ratePercent: 24 }, { months: 12, ratePercent: 12 }, { months: 24, ratePercent: 20 }]],
      [15, [{ months: 4, ratePercent: 17 }, { months: 16, ratePercent: 13 }, { months: 28, ratePercent: 17 }]],
      [14, [{ months: 12, ratePercent: 10 }, { months: 24, ratePercent: 10 }, { months: 36, ratePercent: 16 }]],
      [16, [{ months: 6, ratePercent: 16.5 }, { months: 18, ratePercent: 16.5 }, { months: 36, ratePercent: 16 }]],
    ];
    const horizons = [2, 3, 5, 7];
    for (const [spot, points] of curves) {
      for (const horizonYears of horizons) {
        const params = makeParams(spot, points, { horizonYears });
        const plan = resolveAdaptiveEntryPlan(params);
        const v0 = evaluateEntryMonthValue(0, params);
        const vChosen = evaluateEntryMonthValue(plan.chosenMonths[0]!, params);
        expect(vChosen).toBeGreaterThanOrEqual(v0);
      }
    }
  });

  it("resolveRowEntryTranches: диспетчер работает для auto_adaptive и legacy-режимов", () => {
    const params = makeParams(14, [
      { months: 6, ratePercent: 22 },
      { months: 24, ratePercent: 10 },
    ], { spec: makeBondSpec({ ytmPercent: 14 }) });
    const adaptive = resolveRowEntryTranches(
      "auto_adaptive",
      params.spec,
      params.account,
      params.asOfDate,
      params.horizonYears,
      params.macro,
      params.curve,
      params.reinvestMode,
    );
    expect(adaptive.tranches.length).toBeGreaterThanOrEqual(1);
    const lump = resolveRowEntryTranches(
      "lump_sum",
      params.spec,
      params.account,
      params.asOfDate,
      params.horizonYears,
      params.macro,
      params.curve,
      params.reinvestMode,
    );
    expect(lump.tranches).toEqual([{ offsetMonths: 0, share: 1 }]);
  });
});
