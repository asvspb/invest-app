import { describe, expect, it } from "vitest";
import { calculateRetailTax } from "@shared/retail-tax";

describe("calculateRetailTax — НПД", () => {
  it("физлица: 4% с выручки", () => {
    const r = calculateRetailTax("npd", 100_000, 0, 0, "individual");
    expect(r.taxAmount).toBe(4_000);
  });

  it("юрлица: 6% с выручки", () => {
    const r = calculateRetailTax("npd", 100_000, 0, 0, "business");
    expect(r.taxAmount).toBe(6_000);
  });
});

describe("calculateRetailTax — УСН доходы 6%", () => {
  it("налог с выручки, расходы не вычитаются", () => {
    const r = calculateRetailTax("usn-income", 1_000_000, 700_000, 100_000);
    expect(r.taxAmount).toBe(60_000);
  });
});

describe("calculateRetailTax — УСН доходы−расходы", () => {
  it("прибыль 100 000 → 15%", () => {
    const r = calculateRetailTax("usn-dr", 500_000, 400_000, 0);
    expect(r.taxableIncome).toBe(100_000);
    expect(r.taxAmount).toBe(15_000);
  });

  it("убыток → минимальный налог 1% от выручки", () => {
    const r = calculateRetailTax("usn-dr", 1_000_000, 1_200_000, 0);
    expect(r.taxableIncome).toBe(0);
    expect(r.taxAmount).toBe(10_000);
  });
});

describe("calculateRetailTax — ОСНО (прогрессивный НДФЛ)", () => {
  it("база 1 млн → 13%", () => {
    expect(calculateRetailTax("osno", 1_000_000, 0, 0).taxAmount).toBe(130_000);
  });

  it("база 3 млн → 312 000 + 15% на превышение", () => {
    expect(calculateRetailTax("osno", 3_000_000, 0, 0).taxAmount).toBe(402_000);
  });

  it("убыток не облагается", () => {
    expect(calculateRetailTax("osno", 500_000, 900_000, 0).taxAmount).toBe(0);
  });

  it("шкала 13–22% (176-ФЗ): 2.4M / 5M / 10M / 25M", () => {
    expect(calculateRetailTax("osno", 2_400_000, 0, 0).taxAmount).toBe(312_000);
    expect(calculateRetailTax("osno", 5_000_000, 0, 0).taxAmount).toBe(702_000);
    const r10 = calculateRetailTax("osno", 10_000_000, 0, 0);
    expect(r10.taxAmount).toBe(1_602_000);
    expect(r10.note).toContain("13–22%");
    expect(calculateRetailTax("osno", 25_000_000, 0, 0).taxAmount).toBe(4_402_000);
  });
});
