import { describe, expect, it } from "vitest";
import { buildEventsFromData, type EventLot, type EventsInput } from "../portfolio-events";

const TODAY = "2026-12-04";

function inDays(days: number): string {
  const date = new Date(`${TODAY}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const lot = (overrides: Partial<EventLot> = {}): EventLot => ({
  id: 1,
  account_type: "BROKER",
  secid: "SU26242RMFS6",
  title: "ОФЗ 26242",
  maturity_date: null,
  offer_date: null,
  buy_date: "2024-01-01",
  ...overrides,
});

const input = (overrides: Partial<EventsInput> = {}): EventsInput => ({
  today: TODAY,
  lots: [],
  durationYears: null,
  valuationStale: false,
  policy: null,
  keyRate: null,
  keyRateDate: TODAY,
  keyRateSource: "observations",
  ...overrides,
});

const types = (events: ReturnType<typeof buildEventsFromData>): string[] => events.map((event) => event.type);

describe("portfolio-events: maturities and offers", () => {
  it("uses 90/30/7 and 60/14 thresholds", () => {
    expect(types(buildEventsFromData(input({ lots: [lot({ maturity_date: inDays(120) })] })))).not.toContain("maturity");
    expect(buildEventsFromData(input({ lots: [lot({ maturity_date: inDays(80) })] }))[0]?.severity).toBe("warning");
    expect(buildEventsFromData(input({ lots: [lot({ maturity_date: inDays(5) })] }))[0]?.severity).toBe("critical");
    expect(buildEventsFromData(input({ lots: [lot({ offer_date: inDays(50) })] }))[0]?.severity).toBe("warning");
    expect(buildEventsFromData(input({ lots: [lot({ offer_date: inDays(10) })] }))[0]?.severity).toBe("critical");
  });
});

describe("portfolio-events: LDV, roll-down, key rate and staleness", () => {
  it("emits LDV only for a brokered lot", () => {
    const broker = buildEventsFromData(input({
      lots: [lot({ account_type: "BROKER", buy_date: inDays(-3 * 365 + 10) })],
    }));
    expect(types(broker)).toContain("ldv");
    const iis = buildEventsFromData(input({
      lots: [lot({ account_type: "IIS3", buy_date: inDays(-3 * 365 + 10) })],
    }));
    expect(types(iis)).not.toContain("ldv");
  });

  it("reports roll-down above D_max and below the target duration", () => {
    const policy = { anchor_key_rate: 14, maxDurationYears: 3, weights: { ofz_pd_ladder: 1 } };
    const high = buildEventsFromData(input({ policy, durationYears: 4 }));
    expect(types(high)).toContain("roll_down");
    expect(high.find((event) => event.type === "roll_down")?.severity).toBe("warning");
    const low = buildEventsFromData(input({ policy, durationYears: 1 }));
    expect(types(low)).toContain("roll_down");
  });

  it("uses the cached key rate when observations are missing", () => {
    const policy = { anchor_key_rate: 14, maxDurationYears: 4, weights: {} };
    const cached = buildEventsFromData(input({ policy, keyRate: 17, keyRateSource: "cached" }));
    expect(types(cached)).toContain("key_rate");
    expect(cached[0]?.detailRu).toContain("живая ставка");
    const calm = buildEventsFromData(input({ policy, keyRate: 15 }));
    expect(types(calm)).not.toContain("key_rate");
  });

  it("adds a stale-data warning", () => {
    expect(types(buildEventsFromData(input({ valuationStale: true })))).toContain("stale");
  });
});
