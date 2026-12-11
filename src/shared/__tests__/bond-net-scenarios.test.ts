import { describe, expect, it } from "vitest";
import { buildCouponSeries, netScenario } from "../bond-net-scenarios";

describe("buildCouponSeries", () => {
  it("builds semi-annual coupon dates anchored on nextCouponDate up to matDate", () => {
    const series = buildCouponSeries(1000, 34.41, 2, "2026-06-15", "2027-12-15");
    expect(series.map((c) => c.date)).toEqual([
      "2026-06-15",
      "2026-12-15",
      "2027-06-15",
      "2027-12-15",
    ]);
    expect(series.every((c) => c.amount === 34.41)).toBe(true);
  });

  it("returns empty array when coupon or nextCouponDate is missing", () => {
    expect(buildCouponSeries(1000, 0, 2, "2026-06-15", "2027-12-15")).toEqual([]);
    expect(buildCouponSeries(1000, 34.41, 2, null, "2027-12-15")).toEqual([]);
  });
});

describe("netScenario", () => {
  const base26239 = {
    pricePercent: 60,
    faceValue: 1000,
    couponRub: 34.41,
    couponsPerYear: 2,
    nextCouponDate: "2026-06-15",
    maturityDate: "2030-07-23",
    buyDate: "2025-12-12",
    nkdRub: 0,
    keyRatePercent: 14,
  };

  it("computes 26239-like scenario across standard, ldv, iis3 with monotonicity", () => {
    const std = netScenario({ ...base26239, taxMode: "standard" });
    const ldv = netScenario({ ...base26239, taxMode: "ldv" });
    const iis = netScenario({ ...base26239, taxMode: "iis3" });

    expect(std).not.toBeNull();
    expect(ldv).not.toBeNull();
    expect(iis).not.toBeNull();

    expect(iis!.effectiveAnnualPercent!).toBeGreaterThanOrEqual(ldv!.effectiveAnnualPercent!);
    expect(ldv!.effectiveAnnualPercent!).toBeGreaterThanOrEqual(std!.effectiveAnnualPercent!);
    expect(std!.simpleAnnualPercent!).toBeGreaterThan(std!.effectiveAnnualPercent!);
  });

  it("ldv equals standard when maturity is < 3 years away", () => {
    const shortInput = {
      ...base26239,
      maturityDate: "2027-12-15",
      buyDate: "2025-12-12",
    };
    const std = netScenario({ ...shortInput, taxMode: "standard" });
    const ldv = netScenario({ ...shortInput, taxMode: "ldv" });
    expect(ldv).toEqual(std);
  });

  it("returns null when coupon, nextCouponDate, or maturityDate is invalid/past", () => {
    expect(netScenario({ ...base26239, couponRub: 0, taxMode: "standard" })).toBeNull();
    expect(netScenario({ ...base26239, nextCouponDate: null, taxMode: "standard" })).toBeNull();
    expect(netScenario({ ...base26239, maturityDate: "2025-01-01", taxMode: "standard" })).toBeNull();
  });
});
