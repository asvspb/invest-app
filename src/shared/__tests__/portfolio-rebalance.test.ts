import { describe, expect, it } from "vitest";
import { buildRebalancePlan, driftTriggered, type RebalanceLot } from "@shared/portfolio-rebalance";
import { addCalendarYears } from "@shared/portfolio-rebalance-tax";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import { WEIGHT_BOUNDS } from "@shared/portfolio-presets";
import { evaluateGates, type GateInputs } from "@shared/portfolio-gates";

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

describe("portfolio-rebalance: LDV and cash flow", () => {
  it("charges no tax for a brokered lot held over three years and does not flag it", () => {
    const plan = buildRebalancePlan(input({
      lots: [lot({ id: 1, accountType: "BROKER", quantity: 600, buyDate: "2021-01-01" })],
    }));
    const sell = plan.orders.find((order) => order.side === "sell");
    expect(sell?.estimatedTaxRub).toBe(0);
    expect(sell?.warnings).not.toContain("LDV_AT_RISK");
  });

  it("never flags IIS-3 lots with LDV_AT_RISK", () => {
    const plan = buildRebalancePlan(input({
      lots: [lot({ id: 1, accountType: "IIS3", quantity: 600, buyDate: "2024-01-15" })],
    }));
    const sell = plan.orders.find((order) => order.side === "sell");
    expect(sell?.warnings).not.toContain("LDV_AT_RISK");
    expect(sell?.estimatedTaxRub).toBe(0);
  });

  it("uses free cash before selling overweight lots", () => {
    const plan = buildRebalancePlan(input({
      cashRub: 200_000,
      lots: [lot({ id: 1, quantity: 600, avgBuyPrice: 900, priceRub: 1_000 })],
    }));
    const cashBuy = plan.orders.find((order) => order.reason === "cash_flow");
    const sell = plan.orders.find((order) => order.side === "sell");
    expect(cashBuy?.amountRub).toBeCloseTo(199_900.05, 6);
    expect(cashBuy?.feeRub).toBeCloseTo(99.95, 6);
    expect((cashBuy?.amountRub ?? 0) + (cashBuy?.feeRub ?? 0)).toBeCloseTo(200_000, 6);
    // targets grow with the cash: OFZ must shrink by 120k, financed partly by cash
    expect(sell?.amountRub).toBeCloseTo(120_000, 6);
    expect(plan.feasible).toBe(true);
  });
});

describe("TD-38: календарное ЛДВ, сальдирование БС и комиссия в пулах", () => {
  it("високосный рубеж 2023-03-01 → 2026-03-01: 28.02.2026 налог есть + LDV_AT_RISK", () => {
    const plan = buildRebalancePlan(input({
      asOfDate: "2026-02-28",
      lots: [lot({ id: 1, accountType: "BROKER", quantity: 200, avgBuyPrice: 900, priceRub: 1_000, buyDate: "2023-03-01" })],
    }));
    const sell = plan.orders.find((o) => o.side === "sell")!;
    expect(sell.estimatedTaxRub).toBe(2_600);
    expect(sell.warnings).toContain("LDV_AT_RISK");
  });

  it("01.03.2026 — ровно 3 календарных года: налог 0 и нет LDV_AT_RISK", () => {
    const plan = buildRebalancePlan(input({
      asOfDate: "2026-03-01",
      lots: [lot({ id: 1, accountType: "BROKER", quantity: 200, avgBuyPrice: 900, priceRub: 1_000, buyDate: "2023-03-01" })],
    }));
    const sell = plan.orders.find((o) => o.side === "sell")!;
    expect(sell.estimatedTaxRub).toBe(0);
    expect(sell.warnings).not.toContain("LDV_AT_RISK");
  });

  it("високосная покупка 2024-02-29 → ЛДВ 2027-02-28 (клампинг дня)", () => {
    expect(addCalendarYears("2024-02-29", 3)).toBe("2027-02-28");
    const taxedPlan = buildRebalancePlan(input({
      asOfDate: "2027-02-27",
      lots: [lot({ id: 1, accountType: "BROKER", quantity: 200, avgBuyPrice: 900, priceRub: 1_000, buyDate: "2024-02-29" })],
    }));
    expect(taxedPlan.orders.find((o) => o.side === "sell")!.estimatedTaxRub).toBe(2_600);
    const exemptPlan = buildRebalancePlan(input({
      asOfDate: "2027-02-28",
      lots: [lot({ id: 1, accountType: "BROKER", quantity: 200, avgBuyPrice: 900, priceRub: 1_000, buyDate: "2024-02-29" })],
    }));
    expect(exemptPlan.orders.find((o) => o.side === "sell")!.estimatedTaxRub).toBe(0);
  });

  it("сальдирование БС: убыток −10 000 + прибыль +20 000 → налог 1 300, покупка 198 500.75", () => {
    const plan = buildRebalancePlan(input({
      lots: [
        lot({ id: 1, accountType: "BROKER", quantity: 100, avgBuyPrice: 1_100, priceRub: 1_000, buyDate: "2025-06-01" }),
        lot({ id: 2, accountType: "BROKER", quantity: 100, avgBuyPrice: 800, priceRub: 1_000, buyDate: "2025-06-01" }),
      ],
    }));
    const sells = plan.orders.filter((o) => o.side === "sell");
    const buy = plan.orders.find((o) => o.side === "buy")!;
    expect(sells.find((o) => o.lotId === 1)!.estimatedTaxRub).toBe(0);
    expect(sells.find((o) => o.lotId === 2)!.estimatedTaxRub).toBe(1_300);
    expect(buy.amountRub).toBe(198_500.75);
    expect((buy.amountRub + buy.feeRub).toFixed(2)).toBe("198600.00");
  });

  it("убыток БС −25 000 перекрывает прибыль +20 000 → суммарный налог плана 0", () => {
    const plan = buildRebalancePlan(input({
      lots: [
        lot({ id: 1, accountType: "BROKER", quantity: 100, avgBuyPrice: 1_250, priceRub: 1_000, buyDate: "2025-06-01" }),
        lot({ id: 2, accountType: "BROKER", quantity: 100, avgBuyPrice: 800, priceRub: 1_000, buyDate: "2025-06-01" }),
      ],
    }));
    expect(plan.orders.filter((o) => o.side === "sell").reduce((s, o) => s + o.estimatedTaxRub, 0)).toBe(0);
  });

  it("убыток IIS3 не сальдируется с прибылью БС: налог БС остаётся 2 600", () => {
    const plan = buildRebalancePlan(input({
      lots: [
        lot({ id: 1, accountType: "IIS3", quantity: 100, avgBuyPrice: 1_100, priceRub: 1_000, buyDate: "2025-06-01" }),
        lot({ id: 2, accountType: "BROKER", quantity: 100, avgBuyPrice: 800, priceRub: 1_000, buyDate: "2025-06-01" }),
      ],
    }));
    const sells = plan.orders.filter((o) => o.side === "sell");
    expect(sells.find((o) => o.lotId === 1)!.estimatedTaxRub).toBe(0);
    expect(sells.find((o) => o.lotId === 2)!.estimatedTaxRub).toBe(2_600);
  });
});

describe("Батч 1 §2.3: нормализация after, остаток кэша и фрикции", () => {
  it("after нормирован к 1 при ненулевых налогах, комиссиях и целочисленных лотах; G1 не падает", () => {
    const plan = buildRebalancePlan(input({
      currentWeights: { ofz_pd_ladder: 0.6, corporate_bonds: 0.4 },
      targetWeights: { money_market: 0.5, ofz_pd_ladder: 0.2, corporate_bonds: 0.2, gold: 0.1 },
      lots: [
        lot({ id: 1, accountType: "BROKER", quantity: 600, avgBuyPrice: 900, priceRub: 1_000, buyDate: "2025-06-01" }),
        lot({
          id: 2, accountType: "BROKER", assetClass: "corporate_bonds", secid: "RU000A",
          quantity: 400, avgBuyPrice: 900, priceRub: 1_000, buyDate: "2025-06-01",
        }),
      ],
    }));
    expect(plan.totalTaxRub).toBeGreaterThan(0);
    expect(plan.totalFeeRub).toBeGreaterThan(0);
    expect(plan.residualCashRub).toBeGreaterThanOrEqual(0);
    const sum = ASSET_ORDER.reduce((acc, id) => acc + (plan.after[id] ?? 0), 0);
    expect(Math.abs(sum - 1)).toBeLessThan(1e-6);
    const weights = plan.after;
    const inputs: GateInputs = {
      weights,
      bounds: WEIGHT_BOUNDS,
      portfolioDuration: 0,
      maxDurationYears: 1,
      fxShare: weights.replacement_bonds,
      maxFxShare: 0.3,
      maxFactorCvarShare: 0,
      maxSingleFactorCvarShare: 0.45,
      equityCvarShare: 0,
      maxEquityCvarShare: 0.35,
      expectedNetReturn: 1,
      rReqNetNom: 0,
      dStop: 0.15,
      dTest: 0.13,
      historicalWorstMdd: 0,
      bootstrapProbExceedStop: 0,
      bootstrapCvar95Mdd: 0,
      syntheticWorstLoss: 0,
      reverseStress: { shockVector: weights, mahalanobisDistance: 3, passesDistanceGate: true },
      perturbedWorstLoss: 0,
      riskBudget: {
        volAnnual: 0, cvar95: 0, rcVol: weights, rcCvar: weights,
        portfolioDuration: 0, maxFactorCvarShare: 0, equityCvarShare: 0,
      },
    };
    expect(evaluateGates(inputs).gates.find((gate) => gate.id === "G1")?.status).toBe("PASS");
  });

  it("остаток кэша от целочисленного ceil и фрикций учтён в money_market", () => {
    // Нечётные цены лотов дают остаток кэша после продажи.
    const plan = buildRebalancePlan(input({
      lots: [lot({ id: 1, accountType: "IIS3", quantity: 3, avgBuyPrice: 900, priceRub: 333.33 })],
      currentWeights: { ofz_pd_ladder: 0.3, corporate_bonds: 0.7 },
      targetWeights: { ofz_pd_ladder: 0.1, corporate_bonds: 0.9 },
      totalValueRub: 1_000,
    }));
    expect(plan.orders.length).toBeGreaterThan(0);
    const sum = ASSET_ORDER.reduce((acc, id) => acc + (plan.after[id] ?? 0), 0);
    expect(Math.abs(sum - 1)).toBeLessThan(1e-6);
  });

  it("регрессия 15+: 30 лотов продажи — без ложного «недостаточно средств», налог/комиссии ненулевые", () => {
    const lots: RebalanceLot[] = Array.from({ length: 30 }, (_, i) => lot({
      id: i + 1, accountType: "BROKER", quantity: 10, avgBuyPrice: 800,
      priceRub: 1_000, buyDate: "2025-06-01",
    }));
    const plan = buildRebalancePlan({
      asOfDate: AS_OF,
      totalValueRub: 1_000_000,
      currentWeights: { ofz_pd_ladder: 0.6, corporate_bonds: 0.4 },
      targetWeights: { ofz_pd_ladder: 0.3, corporate_bonds: 0.7 },
      lots,
    });
    expect(plan.orders.length).toBeGreaterThanOrEqual(15);
    expect(plan.feasible).toBe(true);
    expect(plan.violations.join(" ")).not.toContain("недостаточно средств");
    expect(plan.totalTaxRub).toBeCloseTo(7_800, 0);
    expect(plan.totalFeeRub).toBeGreaterThan(0);
    const sum = ASSET_ORDER.reduce((acc, id) => acc + (plan.after[id] ?? 0), 0);
    expect(Math.abs(sum - 1)).toBeLessThan(1e-6);
  });

  it("истинная нехватка средств (лотов меньше нужного) по-прежнему даёт violation", () => {
    const plan = buildRebalancePlan(input({
      lots: [lot({ id: 1, accountType: "BROKER", quantity: 10, avgBuyPrice: 900, priceRub: 1_000, buyDate: "2025-06-01" })],
    }));
    expect(plan.feasible).toBe(false);
    expect(plan.violations.join(" ")).toContain("не хватает лотов");
  });
});
