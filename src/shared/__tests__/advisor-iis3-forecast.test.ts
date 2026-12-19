import { describe, expect, it } from "vitest";
import { addYearsIso } from "@shared/bond-dates";
import { priceBondByYield } from "@shared/bond-xirr";
import { addDaysIso } from "@shared/sandbox-instrument-flows";
import { floaterAccruedAtExit, projectFloaterCoupons, type FloaterSpec } from "@shared/floater-model";
import {
  keyRateAtFraction, keyRateAtPercent, keyRateAverageFraction, type KeyRateCurve,
} from "@shared/key-rate-curve";
import { floaterExitPricePercent } from "@shared/floater-model";
import {
  DEFAULT_IIS3_PORTFOLIOS, DEFAULT_IIS3_SCENARIO_CONFIG,
  type Iis3Leg, type Iis3ScenarioConfig,
} from "@shared/advisor-iis3-types";
import {
  buildScenarioGrid, simulateLeg, simulateRubBondLeg,
} from "@shared/advisor-iis3-engine";
import { simulateFloaterLeg } from "@shared/advisor-iis3-floater";
import { evaluateIis3Comparison } from "@shared/advisor-iis3-compare";
import { parseForecastBranch } from "@shared/advisor-iis3-forecast";

const BUY_DATE = "2026-12-17";
const HORIZON = 5;
const END_DATE = addYearsIso(BUY_DATE, HORIZON);
const SPOT = 14;
const SPREAD = 1.5;
const DAY_MS = 86_400_000;
const DAYS_PER_YEAR = 365;

/** Кривая A из ТЗ: 14% → 12% (12м) → 10% (24м) → 8% (36м). */
const POINTS = [
  { months: 12, ratePercent: 12 },
  { months: 24, ratePercent: 10 },
  { months: 36, ratePercent: 8 },
] as const;
const CURVE: KeyRateCurve = { kind: "points", spotPercent: SPOT, points: POINTS };

function daysBetween(fromIso: string, toIso: string): number {
  return (Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY_MS;
}

function configWithForecast(overrides: Partial<Iis3ScenarioConfig> = {}): Iis3ScenarioConfig {
  return {
    ...DEFAULT_IIS3_SCENARIO_CONFIG,
    ...overrides,
    forecastBranch: { enabled: true, spreadPp: SPREAD, spotPercent: SPOT, points: POINTS },
  };
}

function forecastScenario(config: Iis3ScenarioConfig) {
  const scenario = buildScenarioGrid(config).find((item) => item.id === "key_rate_forecast");
  if (!scenario) throw new Error("key_rate_forecast scenario missing");
  return scenario;
}

describe("advisor-iis3: опциональный столбец «Прогноз КС»", () => {
  it("F1. Без forecastBranch / enabled:false сетка и итоги бит-в-бит прежние", () => {
    const baseGrid = buildScenarioGrid(DEFAULT_IIS3_SCENARIO_CONFIG);
    const disabled: Iis3ScenarioConfig = {
      ...DEFAULT_IIS3_SCENARIO_CONFIG,
      forecastBranch: {
        enabled: false, spreadPp: 5, spotPercent: 20,
        points: [{ months: 6, ratePercent: 20 }, { months: 18, ratePercent: 5 }, { months: 30, ratePercent: 1 }],
      },
    };
    expect(buildScenarioGrid(disabled)).toEqual(baseGrid);
    const { forecastBranch: _omitted, ...legacy } = DEFAULT_IIS3_SCENARIO_CONFIG;
    expect(buildScenarioGrid(legacy)).toEqual(baseGrid);

    const baseEval = evaluateIis3Comparison(DEFAULT_IIS3_PORTFOLIOS, DEFAULT_IIS3_SCENARIO_CONFIG, BUY_DATE);
    const disabledEval = evaluateIis3Comparison(DEFAULT_IIS3_PORTFOLIOS, disabled, BUY_DATE);
    expect(disabledEval).toEqual(baseEval);
  });

  it("F2. enabled:true добавляет ровно один столбец key_rate_forecast с меткой «ср./выход»", () => {
    const baseGrid = buildScenarioGrid(DEFAULT_IIS3_SCENARIO_CONFIG);
    const grid = buildScenarioGrid(configWithForecast());
    expect(grid.length).toBe(baseGrid.length + 1);
    expect(grid.filter((item) => item.id === "key_rate_forecast").length).toBe(1);
    expect(grid.slice(0, baseGrid.length)).toEqual(baseGrid);

    const forecast = grid[grid.length - 1];
    if (!forecast) throw new Error("forecast scenario missing");
    // Кривая A: средняя на [0,5] = 9,80%, точечная на H=5 = 8,00% (+ спред 1,5 п.п. = 9,50%).
    expect(forecast.labelRu).toBe("Прогноз КС (ср. 9,80% / выход 9,50%)");
    expect(forecast.cbrRatePct).toBeCloseTo(9.8, 10);
    expect(forecast.spreadPp).toBe(SPREAD);
    expect(forecast.exitYtmPct).toBeCloseTo(9.5, 10);
    expect(forecast.isStress).toBe(false);
    expect(forecast.isLowRate).toBe(false);
    expect(forecast.forecastCurve).toEqual(CURVE);
  });

  it("F3. Без spotPercent якорь t=0 берётся по умолчанию (14%), точки нормализуются", () => {
    const cfg: Iis3ScenarioConfig = {
      ...DEFAULT_IIS3_SCENARIO_CONFIG,
      forecastBranch: { enabled: true, spreadPp: 0, points: [...POINTS].reverse() },
    };
    const scenario = forecastScenario(cfg);
    expect(scenario.cbrRatePct).toBeCloseTo(9.8, 10);
    expect(scenario.exitYtmPct).toBeCloseTo(8, 10);
    expect(scenario.labelRu).toBe("Прогноз КС (ср. 9,80% / выход 8,00%)");
  });

  it("F4. ОФЗ-ПК: купоны и реинвест — по keyRateAveragePercent, итог сходится с эталоном", () => {
    const cfg = configWithForecast({ horizonYears: HORIZON });
    const scenario = forecastScenario(cfg);
    const mat = addDaysIso(BUY_DATE, 1820);
    const leg: Iis3Leg = {
      id: "SU29032RMFS8", name: "ОФЗ 29032", kind: "rub_bond", currency: "RUB",
      faceValue: 1000, pricePercent: 100, accruedIntRub: 0, couponPercent: 0, couponPeriodDays: 91,
      matDate: mat, coupons: [], hasUnknownCoupons: true, couponModel: "floating", amountRub: 1000,
    };
    const spec: FloaterSpec = {
      faceValue: 1000, matDate: mat, periodDays: 91, nextCouponDate: null,
      knownCouponDates: [], accruedKnown: 0, pricePercent: 100, knownCoupons: [],
    };
    const tEnd = daysBetween(BUY_DATE, END_DATE) / DAYS_PER_YEAR;
    const coupons = projectFloaterCoupons(
      spec, BUY_DATE, mat, (a, b) => keyRateAverageFraction(CURVE, a, b), 0,
    );
    let perBond = 0;
    for (const coupon of coupons) {
      const tCoupon = daysBetween(BUY_DATE, coupon.date) / DAYS_PER_YEAR;
      const rate = keyRateAverageFraction(CURVE, tCoupon, tEnd);
      perBond += coupon.value * Math.pow(1 + rate, daysBetween(coupon.date, END_DATE) / DAYS_PER_YEAR);
    }
    const tMat = daysBetween(BUY_DATE, mat) / DAYS_PER_YEAR;
    perBond += 1000 * Math.pow(1 + keyRateAverageFraction(CURVE, tMat, tEnd), daysBetween(mat, END_DATE) / DAYS_PER_YEAR);

    const actual = simulateFloaterLeg(leg, BUY_DATE, END_DATE, scenario, 0);
    expect(actual).toBeCloseTo(perBond, 8);
    // Золотое значение посчитано независимо по той же кривой A.
    expect(Math.abs(actual - 1617.8774991769)).toBeLessThan(1e-4);
    // Диспетчер использует ту же ветку флоатера (с базисом 0,15 п.п. по умолчанию).
    expect(simulateLeg(leg, BUY_DATE, END_DATE, scenario, cfg))
      .toBe(simulateFloaterLeg(leg, BUY_DATE, END_DATE, scenario));
    // Плоская средняя ставка (без кривой) даёт другой итог — значит задействована кривая, а не константа.
    const { forecastCurve: _flatCurve, ...flatAvgScenario } = scenario;
    expect(simulateFloaterLeg(leg, BUY_DATE, END_DATE, flatAvgScenario, 0)).not.toBeCloseTo(actual, 4);
    expect(Math.abs(simulateFloaterLeg(leg, BUY_DATE, END_DATE, { ...flatAvgScenario, cbrRatePct: SPOT }, 0) - actual))
      .toBeGreaterThan(1);
  });

  it("F5. Длинная ОФЗ-ПД: выход по keyRateAtPercent(H)+spread, реинвест по средней КС", () => {
    const coupons = Array.from({ length: 14 }, (_, i) => ({
      date: `${2027 + i}-12-17`, valueRub: 100,
    }));
    const leg: Iis3Leg = {
      id: "SU26243RMFS4", name: "Длинная ОФЗ-ПД", kind: "rub_bond", currency: "RUB",
      faceValue: 1000, pricePercent: 100, accruedIntRub: 0, couponPercent: 10, couponPeriodDays: 365,
      matDate: "2040-12-17", coupons, amountRub: 1_000_000,
    };
    const cfg = configWithForecast({ horizonYears: HORIZON });
    const scenario = forecastScenario(cfg);
    const exitYtm = keyRateAtPercent(CURVE, HORIZON) + SPREAD;
    expect(scenario.exitYtmPct).toBeCloseTo(exitYtm, 10);
    // Точечная ставка на выходе (8%) + спред (1,5), а не средняя (9,8%).
    expect(scenario.exitYtmPct).toBeCloseTo(9.5, 10);

    const tEnd = daysBetween(BUY_DATE, END_DATE) / DAYS_PER_YEAR;
    let perBond = 0;
    for (const coupon of coupons) {
      if (coupon.date <= BUY_DATE || coupon.date > END_DATE) continue;
      const tCoupon = daysBetween(BUY_DATE, coupon.date) / DAYS_PER_YEAR;
      const rate = keyRateAverageFraction(CURVE, tCoupon, tEnd);
      perBond += coupon.valueRub * Math.pow(1 + rate, daysBetween(coupon.date, END_DATE) / DAYS_PER_YEAR);
    }
    perBond += priceBondByYield(coupons, 1000, END_DATE, exitYtm, "2040-12-17");
    const expected = (1_000_000 / 1000) * perBond;
    const actual = simulateRubBondLeg(leg, BUY_DATE, END_DATE, scenario);
    expect(actual).toBeCloseTo(expected, 6);
    // Золотое значение: 1 000 000 ₽ → ≈ 1 621 786,25 ₽.
    expect(Math.abs(actual - 1_621_786.25382232)).toBeLessThan(0.05);
  });

  it("F6. Стресс-ветка и сетка low/high × спреды не меняются ни на копейку", () => {
    const baseEval = evaluateIis3Comparison(DEFAULT_IIS3_PORTFOLIOS, DEFAULT_IIS3_SCENARIO_CONFIG, BUY_DATE);
    const forecastEval = evaluateIis3Comparison(DEFAULT_IIS3_PORTFOLIOS, configWithForecast(), BUY_DATE);
    expect(forecastEval.scenarios.length).toBe(baseEval.scenarios.length + 1);
    expect(forecastEval.scenarios.slice(0, baseEval.scenarios.length)).toEqual(baseEval.scenarios);
    const newScenario = forecastEval.scenarios[forecastEval.scenarios.length - 1];
    expect(newScenario?.id).toBe("key_rate_forecast");

    for (const evBase of baseEval.evaluations) {
      const evForecast = forecastEval.evaluations.find((ev) => ev.portfolioId === evBase.portfolioId);
      if (!evForecast) throw new Error(`evaluation ${evBase.portfolioId} missing`);
      expect(evForecast.outcomes.length).toBe(evBase.outcomes.length + 1);
      for (const outcome of evBase.outcomes) {
        expect(evForecast.outcomes.find((item) => item.scenarioId === outcome.scenarioId)).toEqual(outcome);
      }
      // Прибыль в прогнозном сценарии ненулевая и конечна.
      const forecastOutcome = evForecast.outcomes.find((item) => item.scenarioId === "key_rate_forecast");
      expect(Number.isFinite(forecastOutcome?.netTerminalRub)).toBe(true);
      expect(forecastOutcome?.isStress).toBe(false);
      // Включение «Прогноз КС» не смещает статистику и ранжирование стресс-сетки.
      expect(evForecast.stats).toEqual(evBase.stats);
    }
    expect(forecastEval.ranking).toEqual(baseEval.ranking);
  });

  it("F8. Длинный ОФЗ-ПК: выход по точечной keyRateAtFraction(CURVE, H), не по средней ставке", () => {
    const mat = addDaysIso(BUY_DATE, 3650);
    const leg: Iis3Leg = {
      id: "SU26252RMFS2", name: "Длинный ОФЗ-ПК", kind: "rub_bond", currency: "RUB",
      faceValue: 1000, pricePercent: 96, accruedIntRub: 0, couponPercent: 0, couponPeriodDays: 91,
      matDate: mat, coupons: [], hasUnknownCoupons: true, couponModel: "floating", amountRub: 1_000_000,
    };
    const cfg = configWithForecast({ horizonYears: HORIZON });
    const scenario = forecastScenario(cfg);
    const spec: FloaterSpec = {
      faceValue: 1000, matDate: mat, periodDays: 91, nextCouponDate: null,
      knownCouponDates: [], accruedKnown: 0, pricePercent: 96, knownCoupons: [],
    };
    const endYears = daysBetween(BUY_DATE, END_DATE) / DAYS_PER_YEAR;
    // Эталон: купоны и их реинвест — по средней КС отрезков, выход — по точечной r(H).
    const coupons = projectFloaterCoupons(spec, BUY_DATE, END_DATE,
      (a, b) => keyRateAverageFraction(CURVE, a, b), 0);
    let couponsGrown = 0;
    for (const coupon of coupons) {
      const tCoupon = daysBetween(BUY_DATE, coupon.date) / DAYS_PER_YEAR;
      couponsGrown += coupon.value * Math.pow(1 + keyRateAverageFraction(CURVE, tCoupon, endYears),
        daysBetween(coupon.date, END_DATE) / DAYS_PER_YEAR);
    }
    const exitPoint = floaterExitPricePercent(spec, BUY_DATE, END_DATE, keyRateAtFraction(CURVE, endYears), 0);
    // НКД на выходе за неполный период (BUY_DATE → END_DATE): 87 дн. после купона 2031-09-21.
    const exitAccrued = floaterAccruedAtExit(spec, BUY_DATE, END_DATE,
      (a, b) => keyRateAverageFraction(CURVE, a, b), 0);
    expect(exitAccrued).toBeGreaterThan(0);
    const dirty0 = 1000 * (96 / 100);
    const expected = (1_000_000 / dirty0) * (couponsGrown + 1000 * (exitPoint / 100) + exitAccrued);
    const actual = simulateFloaterLeg(leg, BUY_DATE, END_DATE, scenario, 0);
    expect(actual).toBeCloseTo(expected, 6);
    // Точечная (8%) и средняя (9,8%) ставки выхода дают разные цены — кривая задействована.
    const exitAvg = floaterExitPricePercent(spec, BUY_DATE, END_DATE, keyRateAverageFraction(CURVE, 0, HORIZON), 0);
    expect(Math.abs(exitPoint - exitAvg)).toBeGreaterThan(0.01);
    const expectedFlatExit = (1_000_000 / dirty0) * (couponsGrown + 1000 * (exitAvg / 100) + exitAccrued);
    expect(actual).not.toBeCloseTo(expectedFlatExit, 2);
  });

  it("F7. Разбор forecastBranch из localStorage: allowlist, клампы, откат на дефолтные точки", () => {
    expect(parseForecastBranch(undefined)).toBeUndefined();
    expect(parseForecastBranch("broken")).toBeUndefined();
    const parsed = parseForecastBranch({
      enabled: true, spreadPp: 999, spotPercent: 70,
      points: [{ months: 24, ratePercent: 10 }, { months: 12, ratePercent: 12 }, { months: 36, ratePercent: 8 }],
    });
    expect(parsed?.enabled).toBe(true);
    expect(parsed?.spreadPp).toBe(20);
    expect(parsed?.spotPercent).toBe(50);
    expect(parsed?.points).toEqual([
      { months: 12, ratePercent: 12 }, { months: 24, ratePercent: 10 }, { months: 36, ratePercent: 8 },
    ]);
    const badPoints = parseForecastBranch({
      enabled: true, points: [{ months: 24, ratePercent: 10 }, { months: 12, ratePercent: 12 }],
    });
    expect(badPoints?.points.length).toBe(3); // неполный набор → дефолтные 3 точки
    const fallback = parseForecastBranch({ enabled: false, points: "bad" });
    expect(fallback?.enabled).toBe(false);
    expect(fallback?.points).toEqual([
      { months: 12, ratePercent: 12 }, { months: 24, ratePercent: 9.5 }, { months: 36, ratePercent: 8 },
    ]);
  });
});
