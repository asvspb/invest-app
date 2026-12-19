import { afterEach, describe, expect, it, vi } from "vitest";
import { addYearsIso, parseIsoDate, toIsoDate } from "@shared/bond-dates";
import type { BondIssDetails } from "@shared/bond-moex";
import type { Iis3Leg, Iis3Scenario } from "@shared/advisor-iis3-types";
import { buildEqualLadderPreset } from "@shared/advisor-iis3-compare";
import { simulateRubBondLeg } from "@shared/advisor-iis3-engine";
import { simulateFloaterLeg } from "@shared/advisor-iis3-floater";
import { bondToInstrument } from "../../app/components/advisor-iis3-data";
import { loadIis3State } from "../../app/components/advisor-iis3-storage";

const BUY_DATE = "2026-12-17";
const END_DATE = addYearsIso(BUY_DATE, 5);
const NO_SPOTS = { USD: 95, CNY: 13, EUR: 102 };

/** Купоны 9-го числа (живой ISS SU29032RMFS8, сверено 19.12.2026): с 2027-03 по `lastYear`-12. */
function issQuarterlyDates(lastYear: number): string[] {
  const dates: string[] = [];
  for (let year = 2027; year <= lastYear; year += 1) {
    for (const month of ["03", "06", "09", "12"]) dates.push(`${year}-${month}-09`);
  }
  return dates;
}

function floaterLeg(overrides: Partial<Iis3Leg> = {}): Iis3Leg {
  return {
    id: "SU29032RMFS8", name: "ОФЗ 29032", kind: "rub_bond", currency: "RUB",
    faceValue: 1000, pricePercent: 100, accruedIntRub: 0, couponPercent: null, couponPeriodDays: 90,
    matDate: "2031-12-09", coupons: [], hasUnknownCoupons: true, couponModel: "floating",
    nextCouponDate: "2027-03-09", amountRub: 1000,
    ...overrides,
  };
}

function scenario(cbrRatePct: number, overrides: Partial<Iis3Scenario> = {}): Iis3Scenario {
  return {
    id: "t", labelRu: "t", cbrRatePct, spreadPp: 0, exitYtmPct: cbrRatePct, isStress: false, isLowRate: false,
    ...overrides,
  };
}

function bond(overrides: Partial<BondIssDetails> = {}): BondIssDetails {
  return {
    secid: "SU29032RMFS8", isin: "RU000A10GRG6", shortName: "ОФЗ 29032", name: "ОФЗ-ПК 29032 09/12/2043",
    boardId: "TQOB", faceValue: 1000, bondType: "Облигация с плавающим купоном", faceUnit: "RUB", currencyId: "SUR",
    lotSize: 1, pricePercent: 92.6, priceSource: "LAST", quoteTime: null, accruedInt: 4.6, yieldPercent: 17.64,
    couponPercent: null, couponPeriodDays: 90, matDate: "2043-12-09", offerDate: null, coupons: [],
    hasAmortization: false, hasUnknownCoupons: true, lastCouponDate: null, nextCouponDate: "2027-03-09",
    nextCouponValue: null,
    ...overrides,
  };
}

/** Позиция, прочитанная из localStorage (заглушка), как её видит конструктор после перезагрузки. */
function storedLeg(legFields: Record<string, unknown>): Iis3Leg | undefined {
  const portfolio = { id: "p", name: "Состав", legs: [{ ...floaterLeg(), ...legFields }] };
  vi.stubGlobal("localStorage", { getItem: () => JSON.stringify({ version: 1, config: {}, portfolios: [portfolio] }) });
  return loadIis3State().portfolios[0]?.legs[0];
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("advisor-iis3-floater: couponDates — даты купонов ISS с неизвестной суммой", () => {
  it("C1. календарь по датам ISS: терминал 1,9629293 на 1 ₽ (КС 14 %, погашение внутри горизонта)", () => {
    const leg = floaterLeg({ couponDates: issQuarterlyDates(2031) });
    const terminal = simulateFloaterLeg(leg, BUY_DATE, END_DATE, scenario(14));
    // Эталон посчитан независимо: Σ 1000·0,1385·d_k/365·1,14^((END−d_k)/365) + 1000·1,14^(8/365), d_k — дни между датами ISS.
    expect(terminal / leg.amountRub).toBeCloseTo(1.9629292939, 8);
    // Без couponDates (leg, сохранённый до фикса) даты терялись — календарь синтетический, итог иной.
    const legacy = simulateFloaterLeg(floaterLeg(), BUY_DATE, END_DATE, scenario(14));
    expect(legacy).not.toBeCloseTo(terminal, 8);
  });

  it("C2. bondToInstrument передаёт bond.couponDates", () => {
    const couponDates = issQuarterlyDates(2043);
    expect(bondToInstrument(bond({ couponDates }), NO_SPOTS).couponDates).toBe(couponDates);
    expect(bondToInstrument(bond(), NO_SPOTS).couponDates).toBeUndefined();
  });

  it("C3. хранилище нормализует couponDates: валидные ISO, сортировка, уникальность", () => {
    const leg = storedLeg({
      couponDates: ["2027-06-09", "2027-03-09", "2027-06-09", "2027-13-45", "2027-02-30", null, 42, "0000-00-00"],
    });
    expect(leg?.couponDates).toEqual(["2027-03-09", "2027-06-09"]);
    // Не массив / поле отсутствует → поле не проставляется: модель берёт даты известных купонов.
    expect(storedLeg({ couponDates: "2027-03-09" })?.couponDates).toBeUndefined();
    expect(storedLeg({})?.couponDates).toBeUndefined();
  });

  it("C4. шок маржи +2 п.п. — только при isStress и выходной YTM > КС", () => {
    const long = floaterLeg({ matDate: "2043-12-09", pricePercent: 92.6, couponDates: issQuarterlyDates(2043) });
    const base = simulateFloaterLeg(long, BUY_DATE, END_DATE, scenario(8));
    // Кривая не отвязалась (выход = КС): шока нет, результат совпадает с обычным сценарием.
    const stressFlat = simulateFloaterLeg(long, BUY_DATE, END_DATE, scenario(8, { isStress: true, exitYtmPct: 8 }));
    const stressUp = simulateFloaterLeg(long, BUY_DATE, END_DATE, scenario(8, { isStress: true, exitYtmPct: 18 }));
    expect(stressFlat).toBeCloseTo(base, 8);
    expect(stressUp).toBeLessThan(base);
  });

  it("C5. немоделируемый флоатер: floating_unsupported сохраняется и не считается флоатером", () => {
    expect(storedLeg({ couponModel: "floating_unsupported" })?.couponModel).toBe("floating_unsupported");
    expect(storedLeg({ couponModel: "чего-то" })?.couponModel).toBe("fixed");
    const corp = bond({
      secid: "RU000A107RZ0", bondType: "Облигация с переменным купоном", couponPeriodDays: 91,
    });
    expect(bondToInstrument(corp, NO_SPOTS).couponModel).toBe("floating_unsupported");
    const oldOfz = bond({ secid: "SU29007RMFS5", bondType: "Облигация с плавающим купоном", couponPeriodDays: 182 });
    expect(bondToInstrument(oldOfz, NO_SPOTS).couponModel).toBe("floating_unsupported");
    // Формула RUONIA + 0 (fallback сервера для старых ОФЗ-ПК) → floating.
    expect(bondToInstrument(bond({ floaterBenchmark: "RUONIA", floaterSpreadPp: 0 }), NO_SPOTS).couponModel)
      .toBe("floating");
    // Флоатер без формулы ISS (старый снимок / CPI) → floating_unsupported.
    expect(bondToInstrument(bond(), NO_SPOTS).couponModel).toBe("floating_unsupported");
  });

  it("C9. bondToInstrument пробрасывает формулу ISS: KEY_RATE + 2,80 → floating", () => {
    const keyed = bondToInstrument(bond({ floaterBenchmark: "KEY_RATE", floaterSpreadPp: 2.8 }), NO_SPOTS);
    expect(keyed.floaterBenchmark).toBe("KEY_RATE");
    expect(keyed.floaterSpreadPp).toBe(2.8);
    expect(keyed.couponModel).toBe("floating");
    const cpi = bond({ floaterBenchmark: null, floaterSpreadPp: null });
    expect(bondToInstrument(cpi, NO_SPOTS).floaterBenchmark).toBeNull();
    expect(bondToInstrument(cpi, NO_SPOTS).floaterSpreadPp).toBeNull();
  });

  it("C8. хранилище: allowlist floaterBenchmark и clamp floaterSpreadPp (round-trip)", () => {
    const kept = storedLeg({ floaterBenchmark: "KEY_RATE", floaterSpreadPp: 2.8 });
    expect(kept?.floaterBenchmark).toBe("KEY_RATE");
    expect(kept?.floaterSpreadPp).toBe(2.8);
    // Невалидный бенчмарк ("CPI") отбрасывается, спред вне диапазона зажимается.
    expect(storedLeg({ floaterBenchmark: "CPI", floaterSpreadPp: 2.8 })?.floaterBenchmark).toBeNull();
    expect(storedLeg({ floaterBenchmark: "RUONIA", floaterSpreadPp: 99 })?.floaterSpreadPp).toBe(25);
    expect(storedLeg({ floaterBenchmark: "RUONIA", floaterSpreadPp: -99 })?.floaterSpreadPp).toBe(-10);
    expect(storedLeg({ floaterBenchmark: "RUONIA", floaterSpreadPp: "2,8" })?.floaterSpreadPp).toBeNull();
    expect(storedLeg({})?.floaterBenchmark).toBeNull();
  });

  it("C6. floating_unsupported не попадает в «Лестницу ОФЗ»; пустой couponDates → fallback на known", () => {
    const unsupported = {
      ...bondToInstrument(bond({ secid: "SU29010RMFS4", name: "ОФЗ-ПК 29010", matDate: "2034-12-06" }), NO_SPOTS),
      couponModel: "floating_unsupported" as const,
    };
    const preset = buildEqualLadderPreset([unsupported], 1_000_000, 5, BUY_DATE);
    expect(preset.legs.some((leg) => leg.id === "SU29010RMFS4")).toBe(false);
    // couponDates: [] (снимок/пустая секция ISS) не отменяет даты известных купонов.
    const known = { date: "2027-06-09", valueRub: 35 };
    const withEmpty = floaterLeg({ couponDates: [], coupons: [{ date: known.date, valueRub: known.valueRub }] });
    const withAbsent = floaterLeg({ coupons: [{ date: known.date, valueRub: known.valueRub }] });
    expect(simulateFloaterLeg(withEmpty, BUY_DATE, END_DATE, scenario(14)))
      .toBe(simulateFloaterLeg(withAbsent, BUY_DATE, END_DATE, scenario(14)));
  });

  it("C7. floating_unsupported: выход = чистая цена + НКД (1031,00 ₽), не зависит от exitYtm", () => {
    const DAY_MS = 86_400_000;
    const matMs = parseIsoDate("2034-12-06") ?? 0;
    const coupons = Array.from({ length: 16 }, (_, i) => ({
      date: toIsoDate(matMs - (15 - i) * 182 * DAY_MS), valueRub: 77.84,
    }));
    expect(coupons.some((c) => c.date === "2031-12-10")).toBe(true);
    expect(coupons.some((c) => c.date === "2032-06-09")).toBe(true);
    const endDate = "2031-12-19";
    const dirty0 = 1000 * 1.02715 + 2.57;
    const leg = floaterLeg({
      id: "SU29010RMFS4", name: "ОФЗ 29010", pricePercent: 102.715, accruedIntRub: 2.57,
      couponPeriodDays: 182, matDate: "2034-12-06", couponModel: "floating_unsupported",
      coupons, amountRub: dirty0,
    });
    // Без купонов внутри интервала владения: терминал = qty · тело выхода = 1027,15 + 3,85 = 1031,00 ₽.
    expect(simulateRubBondLeg(leg, endDate, endDate, scenario(14, { exitYtmPct: 8 }))).toBeCloseTo(1031, 8);
    const early = { ...leg, amountRub: 1000 };
    const low = simulateRubBondLeg(early, BUY_DATE, endDate, scenario(14, { exitYtmPct: 8 }));
    const high = simulateRubBondLeg(early, BUY_DATE, endDate, scenario(14, { exitYtmPct: 18 }));
    expect(low).toBe(high);
    const fixed = { ...early, couponModel: "fixed" as const };
    const fixedLow = simulateRubBondLeg(fixed, BUY_DATE, endDate, scenario(14, { exitYtmPct: 8 }));
    const fixedHigh = simulateRubBondLeg(fixed, BUY_DATE, endDate, scenario(14, { exitYtmPct: 18 }));
    expect(fixedLow).not.toBe(fixedHigh);
  });
});
