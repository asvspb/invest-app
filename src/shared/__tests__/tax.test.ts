import { describe, expect, it } from "vitest";
import {
  applyBrackets,
  applyProgressiveTax,
  applyProgressiveTax2027,
  TAX_SCALE_2026,
  TAX_SCALE_2027,
  calculateTax,
} from "@shared/tax";

describe("applyProgressiveTax — шкала 2026 (13% до 2.4 млн, 15% выше)", () => {
  it("13% ниже порога", () => {
    expect(applyProgressiveTax(1_000_000)).toBe(130_000);
  });

  it("на пороге 2.4 млн ещё 13%", () => {
    expect(applyProgressiveTax(2_400_000)).toBe(312_000);
  });

  it("выше порога: 13% + 15% на превышение", () => {
    expect(applyProgressiveTax(3_400_000)).toBe(462_000);
  });

  it("ноль даёт ноль", () => {
    expect(applyProgressiveTax(0)).toBe(0);
  });

  it("отрицательная база не облагается", () => {
    expect(applyProgressiveTax(-5)).toBe(0);
  });
});

describe("applyProgressiveTax2027 — шкала 363-ФЗ (13/15/18/20/22)", () => {
  it("13% до порога 2,4 млн", () => {
    expect(applyProgressiveTax2027(1_000_000)).toBe(130_000);
  });

  it("2,4–5 млн: 15% на превышение (совпадает со шкалой 2026)", () => {
    expect(applyProgressiveTax2027(3_400_000)).toBe(462_000);
  });

  it("5–20 млн: 18% на превышение", () => {
    expect(applyProgressiveTax2027(6_000_000)).toBe(882_000);
  });

  it("20–50 млн: 20% на превышение", () => {
    expect(applyProgressiveTax2027(21_000_000)).toBe(3_602_000);
  });

  it("свыше 50 млн: 22% на превышение", () => {
    expect(applyProgressiveTax2027(60_000_000)).toBe(11_602_000);
  });

  it("ноль и отрицательная база не облагаются", () => {
    expect(applyProgressiveTax2027(0)).toBe(0);
    expect(applyProgressiveTax2027(-1_000_000)).toBe(0);
  });
});

describe("applyBrackets — произвольная шкала", () => {
  it("пустая шкала даёт ноль", () => {
    expect(applyBrackets(1_000_000, [])).toBe(0);
  });

  it("шкала 2026 и 2027 совпадают до 5 млн", () => {
    expect(applyBrackets(4_900_000, TAX_SCALE_2026))
      .toBe(applyBrackets(4_900_000, TAX_SCALE_2027));
  });

  it("шкала 2027 дороже шкалы 2026 выше 5 млн", () => {
    expect(applyBrackets(10_000_000, TAX_SCALE_2027))
      .toBeGreaterThan(applyBrackets(10_000_000, TAX_SCALE_2026));
  });
});

describe("calculateTax — необлагаемый лимит = 1 млн × ключевая ставка", () => {
  it("1.4 млн при ставке 16%: вычет 160 000, налог 161 200", () => {
    const r = calculateTax([1_400_000], 0, 16);
    expect(r.yearlyLimit).toBe(160_000);
    expect(r.taxableIncome).toBe(1_240_000);
    expect(r.taxAmount).toBe(161_200);
  });

  it("доход ниже лимита не облагается", () => {
    expect(calculateTax([100_000], 0, 16).taxAmount).toBe(0);
  });

  it("лимит применяется к каждому году отдельно", () => {
    const r = calculateTax([500_000, 500_000], 0, 16);
    expect(r.taxableIncome).toBe(680_000);
    expect(r.taxAmount).toBe(88_400);
  });

  it("нулевая ставка снимает лимит: 1 млн облагается полностью", () => {
    const r = calculateTax([1_000_000], 0, 0);
    expect(r.yearlyLimit).toBe(0);
    expect(r.taxAmount).toBe(130_000);
  });
});
