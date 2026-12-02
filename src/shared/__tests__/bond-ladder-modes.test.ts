import { describe, expect, it } from "vitest";
import { planLadderMode } from "../bond-ladder-modes";

const BASE = {
  capital: 1_000_000,
  manualCost: 0,
  horizonMonths: 36,
  stepMonths: 12,
  budgetPerRung: 300_000,
  customDates: [] as string[],
};

describe("planLadderMode", () => {
  it("horizon: число ступеней = горизонт / шаг", () => {
    expect(planLadderMode("horizon", BASE)).toEqual({ rungCount: 3 });
    expect(planLadderMode("horizon", { ...BASE, horizonMonths: 18, stepMonths: 6 }))
      .toEqual({ rungCount: 3 });
  });

  it("budget: остаток капитала делится на бюджет ступени", () => {
    const plan = planLadderMode("budget", { ...BASE, manualCost: 100_000 });
    expect(plan.rungCount).toBe(3);
    expect(plan.autoBudgetPerRung).toBe(300_000);
    expect(plan.warning).toBeUndefined();
  });

  it("budget: остатка меньше бюджета — 0 ступеней и предупреждение", () => {
    const plan = planLadderMode("budget", { ...BASE, capital: 100_000 });
    expect(plan.rungCount).toBe(0);
    expect(plan.warning).toContain("меньше бюджета");
  });

  it("dates: сортирует, дедуплицирует и режет до 12", () => {
    const plan = planLadderMode("dates", {
      ...BASE,
      customDates: ["2028-01-01", "2027-01-01", "2027-01-01"],
    });
    expect(plan.targetDates).toEqual(["2027-01-01", "2028-01-01"]);
    expect(plan.rungCount).toBe(2);
  });
});
