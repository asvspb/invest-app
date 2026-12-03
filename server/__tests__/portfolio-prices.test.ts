import { describe, expect, it } from "vitest";
import { aggregateAdv, resolveQuoteCurrency } from "../portfolio-prices";

function businessDays(count: number): string[] {
  const result: string[] = [];
  let time = Date.UTC(2026, 11, 2);
  while (result.length < count) {
    const weekday = new Date(time).getUTCDay();
    if (weekday !== 0 && weekday !== 6) result.push(new Date(time).toISOString().slice(0, 10));
    time -= 86_400_000;
  }
  return result.reverse();
}

describe("portfolio-prices: ADV", () => {
  it("averages the last 60 trading days and sums boards of the same day", () => {
    const dates = businessDays(70);
    const rows = dates.map((date, index) => ({ date, value: index < 10 ? 1_000 : 100 }));
    rows.push({ date: dates[69]!, value: 50 });
    const adv = aggregateAdv("SU26242RMFS6", rows);
    expect(adv).not.toBeNull();
    expect(adv?.days).toBe(60);
    expect(adv?.advRub).toBeCloseTo(6_050 / 60, 6);
    expect(adv?.stale).toBe(false);
    expect(adv?.asOfDate).toBe(dates[69]);
  });

  it("marks fewer than 20 days as stale and returns null without data", () => {
    const dates = businessDays(10);
    const thin = aggregateAdv("X", dates.map((date) => ({ date, value: 100 })));
    expect(thin?.days).toBe(10);
    expect(thin?.stale).toBe(true);
    expect(aggregateAdv("X", [])).toBeNull();
  });
});

describe("portfolio-prices: quote currency", () => {
  it("uses FACEUNIT for bonds and CURRENCYID for shares/currency", () => {
    expect(resolveQuoteCurrency("bonds", "USD", "SUR")).toBe("USD");
    expect(resolveQuoteCurrency("bonds", "SUR", "USD")).toBe("RUB");
    // GLDRUB_TOM on CETS: FACEUNIT="GLD", CURRENCYID="RUB" — the quote is in rubles.
    expect(resolveQuoteCurrency("currency", "GLD", "RUB")).toBe("RUB");
    expect(resolveQuoteCurrency("shares", "SUR", "RUB")).toBe("RUB");
    expect(resolveQuoteCurrency("shares", null, null)).toBe("RUB");
  });
});
