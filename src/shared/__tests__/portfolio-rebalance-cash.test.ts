import { describe, expect, it } from "vitest";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import { buildRebalancePlan, type RebalanceLot } from "@shared/portfolio-rebalance";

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

describe("Батч 1 FIX NOW #2: cashRub при trigger none и purchasableClasses", () => {
  const balanced = (overrides: Partial<Parameters<typeof buildRebalancePlan>[0]> = {}) => ({
    asOfDate: AS_OF,
    totalValueRub: 1_000_000,
    currentWeights: { ofz_pd_ladder: 0.6, corporate_bonds: 0.4 },
    targetWeights: { ofz_pd_ladder: 0.6, corporate_bonds: 0.4 },
    lots: [
      lot({ id: 1, accountType: "BROKER", quantity: 600, avgBuyPrice: 950, priceRub: 1_000 }),
      lot({
        id: 2, accountType: "BROKER", assetClass: "corporate_bonds", secid: "RU000A",
        quantity: 400, avgBuyPrice: 950, priceRub: 1_000,
      }),
    ],
    ...overrides,
  });

  it("сбалансированный портфель + cashRub > 0 → Level A покупки без продаж", () => {
    const plan = buildRebalancePlan(balanced({ cashRub: 100_000 }));
    expect(plan.trigger).toBe("none");
    expect(plan.orders.length).toBeGreaterThan(0);
    expect(plan.orders.every((order) => order.side === "buy" && order.reason === "cash_flow")).toBe(true);
    expect(plan.orders.some((order) => order.side === "sell")).toBe(false);
    expect(plan.feasible).toBe(true);
    const sum = ASSET_ORDER.reduce((acc, id) => acc + (plan.after[id] ?? 0), 0);
    expect(Math.abs(sum - 1)).toBeLessThan(1e-6);
  });

  it("applyCashFlowBuys проверяет purchasableClasses и даёт violation вместо тихой покупки", () => {
    const plan = buildRebalancePlan(balanced({
      cashRub: 100_000,
      purchasableClasses: ["ofz_pd_ladder"],
    }));
    expect(plan.feasible).toBe(false);
    expect(plan.violations.join(" ")).toContain("corporate_bonds");
    expect(plan.orders.some((order) => order.assetClass === "corporate_bonds")).toBe(false);
    expect(plan.orders.some((order) => order.assetClass === "ofz_pd_ladder" && order.reason === "cash_flow")).toBe(true);
  });
});
