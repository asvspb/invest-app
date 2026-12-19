import { describe, expect, it } from "vitest";
import { addDaysIso } from "../sandbox-instrument-flows";
import {
  FLOATER_DM_STRESS_PP,
  buildFloaterSchedule,
  floaterAccruedAtExit,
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

  it("F5. DM = 0,788 / 1,105 / 1,330 пп.; A(остатка) = 7,754 / 5,947 / 5,104 (огрызок 1-го купона)", () => {
    const long = spec({ matDate: MAT_LONG });
    const dates = buildFloaterSchedule(long, BUY, MAT_LONG).map((p) => p.date);
    // Норма рев. 4: 1-й купон после даты выхода — огрызок от неё; допуск ±0,01 (календарный остаток 11,99 года).
    const expected: Array<[number, number, [number, number], number]> = [
      [0.08, 0.788, [9.38, 9.54], 7.754],
      [0.14, 1.105, [6.69, 6.83], 5.947],
      [0.18, 1.330, [5.56, 5.71], 5.104],
    ];
    for (const [y, dm, all, rest] of expected) {
      const aAll = floaterAnnuity(dates, BUY, y);
      expect(aAll).toBeGreaterThanOrEqual(all[0]);
      expect(aAll).toBeLessThanOrEqual(all[1]);
      expect(Math.abs(floaterAnnuity(dates, "2031-12-17", y) - rest)).toBeLessThanOrEqual(0.01);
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

  it("F9. календарь: 20 дат ISS + назад от matDate (период 90) → 69 купонов", () => {
    const knownCouponDates: string[] = [];
    for (let year = 2027; year <= 2031; year += 1) {
      for (const month of ["03", "06", "09", "12"]) knownCouponDates.push(`${year}-${month}-09`);
    }
    const schedule = buildFloaterSchedule(
      spec({ matDate: MAT_LONG, periodDays: 90, knownCouponDates }), BUY, MAT_LONG,
    );
    const dates = schedule.map((p) => p.date);
    expect(dates).toHaveLength(69);
    expect(dates[68]).toBe(MAT_LONG);
    expect(new Set(dates).size).toBe(69);
    expect(Math.min(...schedule.slice(1).map((p) => p.days))).toBeGreaterThanOrEqual(89);
    expect(Math.max(...schedule.slice(1).map((p) => p.days))).toBeLessThanOrEqual(93);
    // Без фактов ISS — ровный шаг назад от погашения.
    const synthetic = buildFloaterSchedule(spec({ matDate: MAT_LONG }), BUY, MAT_LONG);
    expect(synthetic[synthetic.length - 1]!.date).toBe(MAT_LONG);
    expect(new Set(synthetic.slice(1).map((p) => p.days))).toEqual(new Set([91]));
  });

  it("F11. seam-шаг синтетики: round(gap/period), а не floor", () => {
    const seam = (gapDays: number, period: number) => {
      const matDate = addDaysIso(BUY, gapDays + 120);
      const last = addDaysIso(matDate, -gapDays);
      return buildFloaterSchedule(
        spec({ matDate, periodDays: period, knownCouponDates: [last] }), BUY, matDate,
      );
    };
    const steps = (gapDays: number, period: number) => seam(gapDays, period).slice(1).map((p) => p.days);
    // gap=1080 / period=91 → round(11,87) = 12 периодов по 90 дн. (floor дал бы 11 × 98).
    expect(steps(1080, 91)).toEqual(Array.from({ length: 12 }, () => 90));
    // gap=180 / period=91 → round(1,98) = 2 периода по 90.
    expect(steps(180, 91)).toEqual([90, 90]);
    // gap=100 / period=91 → round(1,10) = 1 период 100 дн., seam пуст.
    const one = seam(100, 91);
    expect(one).toHaveLength(2);
    expect(one.map((p) => p.days)).toEqual([120, 100]);
  });

  it("F12. floaterAccruedAtExit: НКД на выходе (a–e)", () => {
    const C1 = addDaysIso(BUY, 91);
    const C2 = addDaysIso(BUY, 182);
    // (a) endDate на купонной дате — купон выплачен, НКД 0.
    expect(floaterAccruedAtExit(spec(), BUY, C1, flat(0.14))).toBe(0);
    // (b) середина периода 45/91 дн.: 1000 · (r − 0,0015) · 45/365.
    const mid = floaterAccruedAtExit(spec(), BUY, addDaysIso(C1, 45), flat(0.14));
    expect(mid).toBeCloseTo(1000 * (0.14 - 0.0015) * (45 / 365), 10);
    // (c) непрерывность на стыке C2−1 vs C2: сумма купонов + НКД растёт на 1 день.
    const totalAt = (date: string) => projectFloaterCoupons(spec(), BUY, date, flat(0.14), 0.15)
      .reduce((sum, c) => sum + c.value, 0)
      + floaterAccruedAtExit(spec(), BUY, date, flat(0.14), 0.15);
    const dayStep = 1000 * (0.14 - 0.0015) / 365;
    const tMinus2 = totalAt(addDaysIso(C2, -2));
    const tMinus1 = totalAt(addDaysIso(C2, -1));
    const tAt = totalAt(C2);
    expect(tMinus1 - tMinus2).toBeCloseTo(dayStep, 8);
    expect(tAt - tMinus1).toBeCloseTo(dayStep, 8);
    // (d) погашение в пределах горизонта — НКД 0.
    expect(floaterAccruedAtExit(spec(), BUY, MAT_SHORT, flat(0.14))).toBe(0);
    expect(floaterAccruedAtExit(spec(), BUY, addDaysIso(MAT_SHORT, 10), flat(0.14))).toBe(0);
    // (e) продажа внутри 1-го периода с accruedKnown > 0.
    const early = addDaysIso(BUY, 30);
    const withAccrued = spec({ accruedKnown: 4.6 });
    expect(floaterAccruedAtExit(withAccrued, BUY, early, flat(0.14)))
      .toBeCloseTo(4.6 + 1000 * (0.14 - 0.0015) * (30 / 365), 10);
    // Факт следующего купона (knownCoupons) линейно доначисляется от accruedKnown.
    const withFact = spec({ accruedKnown: 4.6, knownCoupons: [{ date: C1, value: 30 }] });
    expect(floaterAccruedAtExit(withFact, BUY, early, flat(0.14)))
      .toBeCloseTo(4.6 + (30 - 4.6) * (30 / 91), 10);
  });

  it("F10. isModelableOfzFloater: только SU29* + плавающий купон + период 85–95 дн.", () => {
    expect(isModelableOfzFloater("SU29032RMFS8", "Облигация с плавающим купоном", 90)).toBe(true);
    expect(isModelableOfzFloater("RU000A123456", "Облигация с переменным купоном", 91)).toBe(false);
    expect(isModelableOfzFloater("SU52RMFS0001", "Облигация с индексируемым номиналом", 91)).toBe(false);
    expect(isModelableOfzFloater("SU29007RMFS3", "Облигация с плавающим купоном", 182)).toBe(false);
    expect(isModelableOfzFloater("SU26243RMFS3", "Облигация с фиксированным (известным) купоном", 182)).toBe(false);
    expect(isModelableOfzFloater("SU29032RMFS8", "Облигация с плавающим купоном", null)).toBe(false);
  });

  // Golden-кейсы Варианта 1 (ТЗ 20.12.2026): формула из ISS description.
  const BUY2 = "2026-12-18";

  it("F11. RU000A10FA64 (KEY_RATE + 2,80 %, 30 дн.): плоская КС 14 % → купон ровно 16,80 % = 13,8082 ₽", () => {
    const mat = addDaysIso(BUY2, 360);
    const floaterSpec = spec({ matDate: mat, periodDays: 30, benchmark: "KEY_RATE", spreadPp: 2.8 });
    const coupons = projectFloaterCoupons(floaterSpec, BUY2, mat, flat(0.14));
    const first = coupons[0]!;
    expect(first.value).toBeCloseTo(1000 * 0.168 * 30 / 365, 4); // 13,8082 ₽, без вычета 0,15 п.п.
    expect(first.value).toBeGreaterThan(1000 * (0.14 - 0.0015) * 30 / 365);
    // НКД в середине первого периода — по ставке 16,80 %.
    expect(floaterAccruedAtExit(floaterSpec, BUY2, addDaysIso(BUY2, 15), flat(0.14)))
      .toBeCloseTo(1000 * 0.168 * 15 / 365, 4);
  });

  it("F12. SU29010RMFS4 (RUONIA + 1,60 %, 182 дн.): факт 77,84 ₽, далее по кривой; выход тянется 102,715 → 100", () => {
    const floaterSpec = spec({
      matDate: "2034-12-06", periodDays: 182, nextCouponDate: "2027-06-16",
      pricePercent: 102.715, benchmark: "RUONIA", spreadPp: 1.6,
      knownCoupons: [{ date: "2027-06-16", value: 77.84 }],
    });
    const coupons = projectFloaterCoupons(floaterSpec, BUY2, "2034-12-06", flat(0.24));
    expect(coupons[0]).toEqual({ date: "2027-06-16", value: 77.84 });
    expect(coupons[1]!.value).toBeGreaterThan(77.84); // 24 % + 1,45 % → строго больше факта
    const low = projectFloaterCoupons(floaterSpec, BUY2, "2034-12-06", flat(0.14));
    expect(low[1]!.value).toBeLessThan(77.84); // 14 % + 1,45 % → меньше факта
    const days = Math.round(
      (Date.parse(low[1]!.date) - Date.parse("2027-06-16")) / 86_400_000,
    );
    expect(low[1]!.value).toBeCloseTo(1000 * 0.1545 * days / 365, 4);
    // Чистая цена выхода до погашения — строго между 100 и 102,715 %.
    const exit = floaterExitPricePercent(floaterSpec, BUY2, "2033-06-06", 0.14);
    expect(exit).toBeGreaterThan(100);
    expect(exit).toBeLessThan(102.715);
  });
});
