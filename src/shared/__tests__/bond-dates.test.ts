import { describe, expect, it } from "vitest";
import { formatRuDate, parseRuDate } from "../bond-dates";
import { couponsPerYearFromPeriod } from "../bond-moex";

describe("formatRuDate / parseRuDate", () => {
  it("форматирует ISO в ДД.ММ.ГГГГ и обратно", () => {
    expect(formatRuDate("2016-04-06")).toBe("06.04.2016");
    expect(parseRuDate("06.04.2016")).toBe("2016-04-06");
    expect(parseRuDate("6/4/2016")).toBe("2016-04-06");
  });

  it("принимает ISO и отвергает несуществующие даты", () => {
    expect(parseRuDate("2031-09-17")).toBe("2031-09-17");
    expect(parseRuDate("31.02.2026")).toBeNull();
    expect(parseRuDate("2016-13-01")).toBeNull();
  });
});

describe("couponsPerYearFromPeriod", () => {
  it("переводит COUPONPERIOD в 1/2/4/12 выплат", () => {
    expect(couponsPerYearFromPeriod(365)).toBe(1);
    expect(couponsPerYearFromPeriod(182)).toBe(2);
    expect(couponsPerYearFromPeriod(91)).toBe(4);
    expect(couponsPerYearFromPeriod(30)).toBe(12);
    expect(couponsPerYearFromPeriod(null)).toBeNull();
  });
});
