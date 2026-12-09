import { describe, expect, it } from "vitest";
import { calculateXirr, priceBondByYield, solveImpliedYtm } from "../bond-xirr";

const cf = (date: string, amount: number) => ({ date, amount });
const coupon = (date: string, valueRub: number) => ({ date, valueRub });

const TEN_COUPONS = [
  "2026-07-01", "2027-01-01", "2027-07-01", "2028-01-01", "2028-07-01",
  "2029-01-01", "2029-07-01", "2030-01-01", "2030-07-01", "2031-01-01",
].map((date) => coupon(date, 50));

describe("calculateXirr", () => {
  it("365 дней: 10 000 → 11 000 = ровно 10%", () => {
    const xirr = calculateXirr([cf("2026-01-01", -1000), cf("2027-01-01", 1100)]);
    expect(xirr).not.toBeNull();
    expect(xirr ?? 0).toBeCloseTo(10, 6);
  });

  it("группирует потоки одной даты", () => {
    const xirr = calculateXirr([
      cf("2026-01-01", -1000),
      cf("2027-01-01", 600),
      cf("2027-01-01", 500),
    ]);
    expect(xirr ?? 0).toBeCloseTo(10, 6);
  });

  it("возвращает null без смены знака", () => {
    expect(calculateXirr([cf("2026-01-01", -1000), cf("2027-01-01", -100)])).toBeNull();
    expect(calculateXirr([cf("2026-01-01", 1000), cf("2027-01-01", 100)])).toBeNull();
  });

  it("возвращает null на одной дате / нулевом span", () => {
    expect(calculateXirr([cf("2026-01-01", -1000)])).toBeNull();
    expect(calculateXirr([cf("2026-01-01", -1000), cf("2026-01-01", 1000)])).toBeNull();
  });

  it("возвращает null на невалидных датах", () => {
    expect(calculateXirr([cf("2026-02-30", -1000), cf("2027-01-01", 1100)])).toBeNull();
    expect(calculateXirr([])).toBeNull();
  });
});

describe("priceBondByYield", () => {
  it("при нулевой доходности суммирует купоны и номинал", () => {
    const price = priceBondByYield(
      [coupon("2026-07-01", 50), coupon("2027-01-01", 50)],
      1000,
      "2026-01-01",
      0,
      "2027-01-01",
    );
    expect(price).toBeCloseTo(1100, 6);
  });

  it("цена падает с ростом доходности", () => {
    const at0 = priceBondByYield(TEN_COUPONS, 1000, "2026-01-01", 0, "2031-01-01");
    const at16 = priceBondByYield(TEN_COUPONS, 1000, "2026-01-01", 16, "2031-01-01");
    expect(at16).toBeLessThan(at0);
  });

  it("невалидные даты / номинал → возвращает номинал", () => {
    expect(priceBondByYield(TEN_COUPONS, 1000, "2026-01-01", 10, "2025-01-01")).toBe(1000);
    expect(priceBondByYield(TEN_COUPONS, 0, "2026-01-01", 10, "2031-01-01")).toBe(0);
  });
});

describe("solveImpliedYtm", () => {
  it("round-trip: цена по 16,59% даёт YTM ≈ 16,59%", () => {
    const price = priceBondByYield(TEN_COUPONS, 1000, "2026-01-01", 16.59, "2031-01-01");
    const ytm = solveImpliedYtm(TEN_COUPONS, 1000, "2026-01-01", price, "2031-01-01");
    expect(ytm).not.toBeNull();
    expect(ytm ?? 0).toBeCloseTo(16.59, 2);
  });

  it("цена дороже pv(0) → 0%", () => {
    const ytm = solveImpliedYtm(TEN_COUPONS, 1000, "2026-01-01", 2000, "2031-01-01");
    expect(ytm).toBe(0);
  });

  it("некорректная цена/даты → null", () => {
    expect(solveImpliedYtm(TEN_COUPONS, 1000, "2026-01-01", 0, "2031-01-01")).toBeNull();
    expect(solveImpliedYtm(TEN_COUPONS, 1000, "2031-01-01", 800, "2031-01-01")).toBeNull();
  });
});
