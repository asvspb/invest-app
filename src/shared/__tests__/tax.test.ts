import { describe, expect, it } from "vitest";
import { applyProgressiveTax, calculateTax } from "@shared/tax";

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
