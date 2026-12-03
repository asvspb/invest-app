import { describe, expect, it } from "vitest";
import { buildRebalancePlan, driftTriggered, type RebalanceLot } from "@shared/portfolio-rebalance";

const AS_OF = "2026-12-04";

const lot = (overrides: Partial<RebalanceLot> = {}): RebalanceLot => ({
  id: 1,
  accountType: "IIS3",
  assetClass: "ofz_pd_ladder",
  secid: "SU26242RMFS6",
  quantity: 100,
  avgBuyPrice: 900,
  priceRub: 1_000,
  buyDate: "2026-06-01",
  ...overrides,
});

const input = (overrides: Partial<Parameters<typeof buildRebalancePlan>[0]> = {}) => ({
  asOfDate: AS_OF,
  totalValueRub: 1_000_000,
  currentWeights: { ofz_pd_ladder: 0.6, corporate_bonds: 0.4 },
  targetWeights: { ofz_pd_ladder: 0.4, corporate_bonds: 0.6 },
  lots: [
    lot({ id: 1, quantity: 600, avgBuyPrice: 900, priceRub: 1_000 }),
  ],
  ...overrides,
});

describe("portfolio-rebalance: trigger", () => {
  it("does nothing inside the corridor", () => {
    const plan = buildRebalancePlan(input({
      currentWeights: { ofz_pd_ladder: 0.41, corporate_bonds: 0.59 },
    }));
    expect(plan.trigger).toBe("none");
    expect(plan.orders).toHaveLength(0);
    expect(plan.feasible).toBe(true);
  });

  it("fires on drift and on the calendar check", () => {
    expect(driftTriggered({ ofz_pd_ladder: 0.6, corporate_bonds: 0.4 }, { ofz_pd_ladder: 0.4, corporate_bonds: 0.6 }))
      .toBe(true);
    expect(buildRebalancePlan(input()).trigger).toBe("drift");
    expect(buildRebalancePlan(input({ calendarDue: true })).trigger).toBe("calendar");
  });
});

describe("portfolio-rebalance: funnel and taxes", () => {
  it("sells the overweight class and buys the underweight one", () => {
    const plan = buildRebalancePlan(input());
    const sell = plan.orders.find((order) => order.side === "sell");
    const buy = plan.orders.find((order) => order.side === "buy");
    expect(sell?.assetClass).toBe("ofz_pd_ladder");
    expect(buy?.assetClass).toBe("corporate_bonds");
    expect(sell?.quantity).toBeGreaterThan(0);
    // IIS-3 proceeds are reused inside IIS-3
    expect(buy?.accountType).toBe("IIS3");
    expect(plan.feasible).toBe(true);
  });

  it("prefers an IIS-3 lot over a brokered one and never touches deposits", () => {
    const plan = buildRebalancePlan(input({
      lots: [
        lot({ id: 1, accountType: "BROKER", quantity: 300 }),
        lot({ id: 2, accountType: "IIS3", quantity: 300 }),
        lot({ id: 3, accountType: "DEPOSIT", quantity: 1_000 }),
      ],
    }));
    const sell = plan.orders.find((order) => order.side === "sell");
    expect(sell?.lotId).toBe(2);
  });

  it("warns when a brokered lot is close to the three-year LDV threshold", () => {
    const plan = buildRebalancePlan(input({
      lots: [lot({ id: 1, accountType: "BROKER", quantity: 600, buyDate: "2024-01-15" })],
    }));
    const sell = plan.orders.find((order) => order.side === "sell");
    expect(sell?.warnings).toContain("LDV_AT_RISK");
    expect(sell?.reason).toBe("ldv");
  });

  it("reports infeasible instead of silently clipping when there is nothing to sell", () => {
    const plan = buildRebalancePlan(input({ lots: [] }));
    expect(plan.feasible).toBe(false);
    expect(plan.violations.length).toBeGreaterThan(0);
  });
});
