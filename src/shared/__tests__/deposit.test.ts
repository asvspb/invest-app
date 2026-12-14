import { describe, expect, it } from "vitest";
import { calculateDeposit } from "@shared/deposit";

const base = {
  initialAmount: 1_000_000,
  months: 12,
  annualPercent: 16,
  monthlyDeposit: 0,
  reinvest: false,
  cbrRate: 14,
  noTax: false,
  showDetails: false,
};

describe("calculateDeposit — без реинвеста", () => {
  const r = calculateDeposit(base);

  it("прибыль 160 000 ₽", () => {
    expect(r.totalProfit).toBeCloseTo(160_000, 2);
  });

  it("лимит 140 000, база 20 000, налог 2 600 ₽", () => {
    expect(r.tax.yearlyLimit).toBeCloseTo(140_000, 2);
    expect(r.tax.taxableIncome).toBeCloseTo(20_000, 2);
    expect(r.tax.taxAmount).toBeCloseTo(2_600, 2);
  });

  it("на руках 1 157 400 ₽", () => {
    expect(r.finalAmount).toBeCloseTo(1_157_400, 2);
  });
});

describe("calculateDeposit — с реинвестом", () => {
  const r = calculateDeposit({ ...base, reinvest: true });

  it("сложный процент даёт 172 270,80 ₽", () => {
    expect(r.totalProfit).toBeCloseTo(172_270.8, 2);
  });

  it("налог 13% с превышения лимита", () => {
    expect(r.tax.taxableIncome).toBeCloseTo(32_270.8, 1);
    expect(r.tax.taxAmount).toBeCloseTo(4_195.2, 1);
  });

  it("на руках считается от фактической прибыли", () => {
    expect(r.finalAmount).toBeCloseTo(1_000_000 + r.totalProfit - r.tax.taxAmount, 2);
  });
});

describe("calculateDeposit — ниже лимита", () => {
  it("100 000 ₽, 12%, реинвест → 12 682,50 ₽ без налога", () => {
    const r = calculateDeposit({
      ...base,
      initialAmount: 100_000,
      annualPercent: 12,
      reinvest: true,
    });
    expect(r.totalProfit).toBeCloseTo(12_682.5, 2);
    expect(r.tax.taxAmount).toBe(0);
  });
});

describe("calculateDeposit — пополнения", () => {
  const r = calculateDeposit({
    ...base,
    initialAmount: 100_000,
    annualPercent: 12,
    monthlyDeposit: 10_000,
  });

  it("копит сумму пополнений", () => {
    expect(r.totalDeposits).toBe(120_000);
  });

  it("прибыль 18 600 ₽, на руках 238 600 ₽", () => {
    expect(r.totalProfit).toBeCloseTo(18_600, 2);
    expect(r.finalAmount).toBeCloseTo(238_600, 2);
  });
});

describe("calculateDeposit — льгота и детализация", () => {
  it("noTax обнуляет налог при любой прибыли", () => {
    const r = calculateDeposit({ ...base, reinvest: true, noTax: true });
    expect(r.tax.taxAmount).toBe(0);
    expect(r.tax.taxableIncome).toBe(0);
  });

  it("showDetails даёт 12 месяцев, без него — пусто", () => {
    expect(calculateDeposit({ ...base, showDetails: true }).months).toHaveLength(12);
    expect(calculateDeposit(base).months).toHaveLength(0);
  });

  it("детализация сходится с итогом", () => {
    const r = calculateDeposit({ ...base, showDetails: true });
    const last = r.months[r.months.length - 1];
    // без реинвеста прибыль не входит в тело: баланс остаётся 1 000 000
    expect(last?.endBalance).toBeCloseTo(1_000_000, 2);
    expect(last?.month).toBe(12);
  });
});

describe("TD-39: санитизация calculateDeposit", () => {
  it("months = 0 → прибыль 0, месячная/годовая 0, months пуст", () => {
    const r = calculateDeposit({ ...base, months: 0, initialAmount: 100_000, annualPercent: 15 });
    expect(r.totalProfit).toBe(0);
    expect(r.monthlyProfit).toBe(0);
    expect(r.yearlyProfit).toBe(0);
    expect(r.finalAmount).toBe(100_000);
    expect(r.months).toEqual([]);
    expect(Number.isFinite(r.tax.taxAmount)).toBe(true);
  });
  it("months = -3, initialAmount = NaN → все поля конечны (нули)", () => {
    const r = calculateDeposit({ ...base, months: -3, initialAmount: Number.NaN });
    expect(r.initialAmount).toBe(0);
    expect(r.totalProfit).toBe(0);
    expect(r.monthlyProfit).toBe(0);
    expect(r.yearlyProfit).toBe(0);
    expect(r.finalAmount).toBe(0);
    for (const key of ["totalProfit", "monthlyProfit", "yearlyProfit", "initialAmount", "totalDeposits", "totalDeposit", "finalAmount"] as const) {
      expect(Number.isFinite(r[key])).toBe(true);
    }
    expect(Number.isFinite(r.tax.taxAmount)).toBe(true);
  });
});
