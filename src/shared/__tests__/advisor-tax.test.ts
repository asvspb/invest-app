import { describe, expect, it } from "vitest";
import { calcAdvisorTax } from "@shared/advisor-tax";
import type { Allocation } from "@shared/advisor-types";
import { DEFAULT_MU_INPUTS, buildExpectedReturns } from "@shared/portfolio-mu";

const mu = buildExpectedReturns(DEFAULT_MU_INPUTS);

const EMPTY: Allocation = {
  money_market: 0,
  ofz_pd_ladder: 0,
  corporate_bonds: 0,
  replacement_bonds: 0,
  gold: 0,
  index_equities: 0,
  bank_deposits: 0,
};

describe("advisor-tax: запрет банковских вкладов на ИИС-3 (ст. 10.2-1 39-ФЗ)", () => {
  const mixed: Allocation = { ...EMPTY, ofz_pd_ladder: 85, bank_deposits: 15 };

  it("ограничивает iisRub контуром ценных бумаг и облагает проценты вкладов сверх вычета", () => {
    const tax = calcAdvisorTax(mixed, 10_000_000, 16, mu, 10_000_000);
    expect(tax.iisRub).toBe(8_500_000);
    expect(tax.bsRub).toBe(1_500_000);
    expect(tax.taxAmountRub).toBeCloseTo(1_254, -1);
    expect(tax.taxAmountRub).toBeGreaterThan(0);
  });

  it("при частичном ИИС (5 млн) освобождает долю бумаг, а не вклады", () => {
    const tax = calcAdvisorTax(mixed, 10_000_000, 16, mu, 5_000_000);
    expect(tax.iisRub).toBe(5_000_000);
    expect(tax.bsRub).toBe(5_000_000);
    expect(tax.taxAmountRub).toBeCloseTo(65_545, -1);
  });

  it("при 100% вкладов iisRub клампится к 0 без NaN", () => {
    const allDep: Allocation = { ...EMPTY, bank_deposits: 100 };
    const tax = calcAdvisorTax(allDep, 1_000_000, 16, mu, 500_000);
    expect(tax.iisRub).toBe(0);
    expect(tax.bsRub).toBe(1_000_000);
    expect(Number.isFinite(tax.taxAmountRub)).toBe(true);
  });

  it("при нулевом капитале возвращает нули без NaN", () => {
    const tax = calcAdvisorTax(mixed, 0, 16, mu, 500_000);
    expect(tax.iisRub).toBe(0);
    expect(tax.bsRub).toBe(0);
    expect(tax.taxAmountRub).toBe(0);
  });
});
