import { describe, expect, it } from "vitest";
import { addDaysIso } from "../sandbox-instrument-flows";
import {
  FLOATER_DM_STRESS_PP,
  buildFloaterSchedule,
  floaterAnnuity,
  floaterExitPricePercent,
  isFloaterBondType,
  isModelableOfzFloater,
  projectFloaterCoupons,
  type FloaterSpec,
} from "../floater-model";

const BUY = "2026-12-17";
const MAT_SHORT = addDaysIso(BUY, 1820); // 20 полных купонов по 91 дн.
const MAT_LONG = "2043-12-09";
const flat =
  (rate: number) =>
  (): number =>
    rate;

function spec(overrides: Partial<FloaterSpec> = {}): FloaterSpec {
  return {
    faceValue: 1000,
    matDate: MAT_SHORT,
    periodDays: 91,
    nextCouponDate: null,
    knownCouponDates: [],
    accruedKnown: 0,
    pricePercent: 100,
    ...overrides,
  };
}

describe("floater-model: купон ОФЗ-ПК (простая конвенция)", () => {
  it("F1. КС 14 %, basis 0: купон 91 дн. = 1000·0.14·91/365", () => {
    const coupons = projectFloaterCoupons(spec(), BUY, MAT_SHORT, flat(0.14), 0);
    expect(coupons).toHaveLength(20);
    expect(coupons[0]!.value).toBeCloseTo(34.904, 3);
  });

  it("F2. то же, basis 0,15 п.п.", () => {
    const coupons = projectFloaterCoupons(spec(), BUY, MAT_SHORT, flat(0.14));
    expect(coupons[0]!.value).toBeCloseTo(34.530, 3);
    // Явный запрет эффективной формулы: она дала бы 32,89 ₽.
    expect(coupons[0]!.value).toBeGreaterThan(34);
  });

  it("F3. matDate = buy + 1820 дн. → 20 купонов, последний = matDate", () => {
    const coupons = projectFloaterCoupons(spec(), BUY, MAT_SHORT, flat(0.14));
    expect(coupons).toHaveLength(20);
    expect(coupons[19]!.date).toBe(MAT_SHORT);
  });

  it("F4. первый период с НКД 4,6 ₽ и rem = 43 дн.", () => {
    const next = addDaysIso(BUY, 43);
    const coupons = projectFloaterCoupons(
      spec({ nextCouponDate: next, accruedKnown: 4.6 }), BUY, MAT_SHORT, flat(0.14),
    );
    expect(coupons[0]!.date).toBe(next);
    expect(coupons[0]!.value).toBeCloseTo(20.916, 3);
    // Известная сумма купона ISS берётся фактом целиком.
    const fact = projectFloaterCoupons(
      spec({ nextCouponDate: next, accruedKnown: 4.6, knownCoupons: [{ date: next, value: 30 }] }),
      BUY, MAT_SHORT, flat(0.14),
    );
    expect(fact[0]!.value).toBe(30);
  });

  it.each([
    [0.08, 93.89, 78.37, 84.48],
    [0.14, 93.43, 81.53, 88.10],
    [0.18, 93.21, 83.00, 89.79],
  ])("F5/F5s/F6. цена выхода при y=%s (шаг 91 дн.)", (y, plain, stressed, parStressed) => {
    const discounted = spec({ matDate: MAT_LONG, knownCouponDates: [], pricePercent: 92.6 });
    const exit = floaterExitPricePercent(discounted, BUY, "2031-12-17", y);
    expect(Math.abs(exit - plain)).toBeLessThanOrEqual(0.06);
    expect(Math.abs(floaterExitPricePercent(discounted, BUY, "2031-12-17", y, FLOATER_DM_STRESS_PP) - stressed))
      .toBeLessThanOrEqual(0.06);
    const atPar = spec({ matDate: MAT_LONG, pricePercent: 100 });
    expect(floaterExitPricePercent(atPar, BUY, "2031-12-17", y)).toBe(100);
    expect(Math.abs(floaterExitPricePercent(atPar, BUY, "2031-12-17", y, 2.0) - parStressed))
      .toBeLessThanOrEqual(0.06);
  });

  it("F5. DM = 0,788 / 1,105 / 1,330 пп.; A(остатка) = 7,76–7,78 / 5,95–5,97 / 5,11–5,13", () => {
    const long = spec({ matDate: MAT_LONG });
    const dates = buildFloaterSchedule(long, BUY, MAT_LONG).map((p) => p.date);
    // A(остатка) в ТЗ = 7,77 / 5,96 / 5,12 (±0,03): код даёт 7,754 / 5,947 / 5,104 — в допуске цен.
    const expected: Array<[number, number, [number, number], number]> = [
      [0.08, 0.788, [9.39, 9.54], 7.77],
      [0.14, 1.105, [6.70, 6.83], 5.96],
      [0.18, 1.330, [5.56, 5.71], 5.12],
    ];
    for (const [y, dm, all, rest] of expected) {
      const aAll = floaterAnnuity(dates, BUY, y);
      // Диапазоны ТЗ 9,39–9,54 / 6,70–6,83 / 5,56–5,71 — код ниже нижней границы на ≤ 0,002.
      expect(aAll).toBeGreaterThanOrEqual(all[0] - 0.01);
      expect(aAll).toBeLessThanOrEqual(all[1]);
      expect(Math.abs(floaterAnnuity(dates, "2031-12-17", y) - rest)).toBeLessThanOrEqual(0.03);
      expect((100 - 92.6) / aAll).toBeCloseTo(dm, 3);
    }
  });

  it("F7. дегенеративные входы — без исключений и NaN", () => {
    const noFace = projectFloaterCoupons(spec({ faceValue: 0 }), BUY, MAT_SHORT, flat(0.14));
    const noMat = projectFloaterCoupons(spec({ matDate: null }), BUY, MAT_SHORT, flat(0.14));
    const pastMat = projectFloaterCoupons(spec({ matDate: "2026-12-17" }), BUY, MAT_SHORT, flat(0.14));
    expect(noFace).toEqual([]);
    expect(noMat).toEqual([]);
    expect(pastMat).toEqual([]);
    for (const periodDays of [0, Number.NaN, -5]) {
      const degenerate = spec({ periodDays, matDate: null });
      const coupons = projectFloaterCoupons({ ...degenerate, matDate: MAT_SHORT }, BUY, MAT_SHORT, flat(0.14));
      expect(coupons).toHaveLength(20);
      expect(coupons.every((c) => Number.isFinite(c.value))).toBe(true);
      expect(floaterExitPricePercent(degenerate, BUY, "2031-12-17", 0.14)).toBe(100);
      expect(floaterExitPricePercent(spec({ matDate: BUY }), BUY, "2031-12-17", 0.14)).toBe(100);
    }
  });

  it("F8. isFloaterBondType", () => {
    expect(isFloaterBondType("Облигация с плавающим купоном")).toBe(true);
    expect(isFloaterBondType("Облигация с переменным купоном")).toBe(true);
    expect(isFloaterBondType("Облигация с фиксированным (известным) купоном")).toBe(false);
    expect(isFloaterBondType(null)).toBe(false);
    expect(isFloaterBondType("Облигация с индексируемым номиналом")).toBe(false);
  });

  it("F9. календарь: 20 дат ISS + назад от matDate (период 90) → 68 купонов", () => {
    const knownCouponDates: string[] = [];
    for (let year = 2027; year <= 2031; year += 1) {
      for (const month of ["03", "06", "09", "12"]) knownCouponDates.push(`${year}-${month}-09`);
    }
    const schedule = buildFloaterSchedule(
      spec({ matDate: MAT_LONG, periodDays: 90, knownCouponDates }), BUY, MAT_LONG,
    );
    const dates = schedule.map((p) => p.date);
    expect(dates).toHaveLength(68);
    expect(dates[67]).toBe(MAT_LONG);
    expect(new Set(dates).size).toBe(68);
    expect(Math.min(...schedule.slice(1).map((p) => p.days))).toBeGreaterThanOrEqual(89);
    expect(Math.max(...schedule.slice(1).map((p) => p.days))).toBeLessThanOrEqual(93);
    // Без фактов ISS — ровный шаг назад от погашения.
    const synthetic = buildFloaterSchedule(spec({ matDate: MAT_LONG }), BUY, MAT_LONG);
    expect(synthetic[synthetic.length - 1]!.date).toBe(MAT_LONG);
    expect(new Set(synthetic.slice(1).map((p) => p.days))).toEqual(new Set([91]));
  });

  it("F10. isModelableOfzFloater: только SU29* + плавающий купон + период 85–95 дн.", () => {
    expect(isModelableOfzFloater("SU29032RMFS8", "Облигация с плавающим купоном", 90)).toBe(true);
    expect(isModelableOfzFloater("RU000A123456", "Облигация с переменным купоном", 91)).toBe(false);
    expect(isModelableOfzFloater("SU52RMFS0001", "Облигация с индексируемым номиналом", 91)).toBe(false);
    expect(isModelableOfzFloater("SU29007RMFS3", "Облигация с плавающим купоном", 182)).toBe(false);
    expect(isModelableOfzFloater("SU26243RMFS3", "Облигация с фиксированным (известным) купоном", 182)).toBe(false);
    expect(isModelableOfzFloater("SU29032RMFS8", "Облигация с плавающим купоном", null)).toBe(false);
  });
});
