import { describe, expect, it } from "vitest";
import {
  classifyFloaterCouponModel, floaterEffectiveOffsetPp, formatFloaterFormulaRu,
  parseIssFloaterFormula, pickFixedFloaterKnownCoupons,
} from "../floater-benchmark";

/** Структура реального description ISS: одна строка = одно поле (columns: name/title/value/…). */
function description(fields: Record<string, string | number | null>): unknown {
  return {
    description: {
      columns: ["name", "title", "value", "type", "category"],
      data: Object.entries(fields).map(([name, value]) => [name, name, value, "string", "general"]),
    },
  };
}

describe("floater-benchmark: формула купона флоатера из ISS description", () => {
  it("B1. парсинг: RREFKEYR + 2.80 → KEY_RATE; RUONIA + 1.60 и RUONIA3M + 0.00 → RUONIA", () => {
    expect(parseIssFloaterFormula(description({
      COUPON_BENCHMARK: "RREFKEYR", COUPON_BENCHMARK_SPREAD: 2.8,
    }))).toEqual({ benchmark: "KEY_RATE", spreadPp: 2.8 });
    expect(parseIssFloaterFormula(description({
      COUPON_BENCHMARK: "RUONIA", COUPON_BENCHMARK_SPREAD: "1.60",
    }))).toEqual({ benchmark: "RUONIA", spreadPp: 1.6 });
    expect(parseIssFloaterFormula(description({
      COUPON_BENCHMARK: "RUONIA3M", COUPON_BENCHMARK_SPREAD: "0,00",
    }))).toEqual({ benchmark: "RUONIA", spreadPp: 0 });
  });

  it("B2. неподдерживаемые формулы → null: CPI, OTHER, пусто, битый/вне диапазона spread", () => {
    expect(parseIssFloaterFormula(description({
      COUPON_BENCHMARK: "CPI", COUPON_BENCHMARK_SPREAD: 1.0,
    }))).toBeNull();
    expect(parseIssFloaterFormula(description({
      COUPON_BENCHMARK: "OTHER", COUPON_BENCHMARK_SPREAD: 4.0,
    }))).toBeNull();
    expect(parseIssFloaterFormula(description({ COUPON_BENCHMARK: "", COUPON_BENCHMARK_SPREAD: 1 }))).toBeNull();
    expect(parseIssFloaterFormula(description({
      COUPON_BENCHMARK: "RREFKEYR", COUPON_BENCHMARK_SPREAD: "abc",
    }))).toBeNull();
    expect(parseIssFloaterFormula(description({
      COUPON_BENCHMARK: "RREFKEYR", COUPON_BENCHMARK_SPREAD: 99,
    }))).toBeNull();
    expect(parseIssFloaterFormula(description({ COUPON_BENCHMARK: "RREFKEYR" }))).toBeNull();
    expect(parseIssFloaterFormula(null)).toBeNull();
    expect(parseIssFloaterFormula({})).toBeNull();
  });

  it("B3. classifyFloaterCouponModel: рублёвый неамортизируемый → floating; амортизация/валюта/CPI → unsupported; фикс → fixed", () => {
    const floating = { bondType: "Облигация с плавающим купоном", currency: "RUB", hasAmortization: false };
    expect(classifyFloaterCouponModel({
      ...floating, formula: { benchmark: "KEY_RATE", spreadPp: 2.8 },
    })).toBe("floating");
    expect(classifyFloaterCouponModel({
      bondType: "Облигация с плавающим купоном", currency: "SUR", hasAmortization: false,
      formula: { benchmark: "RUONIA", spreadPp: 0 },
    })).toBe("floating");
    expect(classifyFloaterCouponModel({
      bondType: "Облигация с плавающим купоном", currency: "RUB", hasAmortization: true,
      formula: { benchmark: "KEY_RATE", spreadPp: 2.8 },
    })).toBe("floating_unsupported");
    expect(classifyFloaterCouponModel({
      bondType: "Облигация с плавающим купоном", currency: "USD", hasAmortization: false,
      formula: { benchmark: "KEY_RATE", spreadPp: 2.8 },
    })).toBe("floating_unsupported");
    expect(classifyFloaterCouponModel({
      bondType: "Облигация с плавающим купоном", currency: "RUB", hasAmortization: false, formula: null,
    })).toBe("floating_unsupported");
    expect(classifyFloaterCouponModel({
      bondType: "Облигация с фиксированным (известным) купоном", currency: "RUB",
      hasAmortization: false, formula: { benchmark: "KEY_RATE", spreadPp: 2.8 },
    })).toBe("fixed");
  });

  it("B4. floaterEffectiveOffsetPp: KEY_RATE → spread; RUONIA → spread − 0,15; undefined → −0,15", () => {
    expect(floaterEffectiveOffsetPp("KEY_RATE", 2.8)).toBeCloseTo(2.8, 10);
    expect(floaterEffectiveOffsetPp("RUONIA", 1.6)).toBeCloseTo(1.45, 10);
    expect(floaterEffectiveOffsetPp("RUONIA", 0)).toBeCloseTo(-0.15, 10);
    expect(floaterEffectiveOffsetPp(undefined, undefined)).toBeCloseTo(-0.15, 10);
    expect(floaterEffectiveOffsetPp(null, null)).toBeCloseTo(-0.15, 10);
  });

  it("B5. pickFixedFloaterKnownCoupons: 16 заглушек SU29010RMFS4 с next 2027-06-16 → ровно 1; без next → не более 1", () => {
    const stubs = Array.from({ length: 16 }, (_, i) => {
      const year = 2027 + Math.floor(i / 2);
      return { date: `${year}-${i % 2 === 0 ? "06" : "12"}-16`, value: 77.84 };
    });
    const kept = pickFixedFloaterKnownCoupons(stubs, "2026-12-18", "2027-06-16");
    expect(kept).toEqual([{ date: "2027-06-16", value: 77.84 }]);
    expect(pickFixedFloaterKnownCoupons(stubs, "2026-12-18", null)).toHaveLength(1);
    expect(pickFixedFloaterKnownCoupons(stubs, "2027-06-16", "2027-06-16"))
      .toEqual([{ date: "2027-12-16", value: 77.84 }]);
  });

  it("B6. formatFloaterFormulaRu: КС + 2,80% / КС / RUONIA + 1,60% / RUONIA / КС − 0,25%", () => {
    expect(formatFloaterFormulaRu("KEY_RATE", 2.8)).toBe("КС + 2,80%");
    expect(formatFloaterFormulaRu("KEY_RATE", 0)).toBe("КС");
    expect(formatFloaterFormulaRu("RUONIA", 1.6)).toBe("RUONIA + 1,60%");
    expect(formatFloaterFormulaRu("RUONIA", 0)).toBe("RUONIA");
    expect(formatFloaterFormulaRu("KEY_RATE", -0.25)).toBe("КС − 0,25%");
  });
});
