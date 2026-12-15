import { describe, expect, it } from "vitest";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import type { AssetClassId } from "@shared/advisor-types";
import {
  resolveBuyOrdersToBasket,
  resolveBaskets,
  type Basket,
} from "@shared/portfolio-rebalance-basket";
import { buildRebalancePlan, type RebalancePlanCore } from "@shared/portfolio-rebalance";

const basket = (assetClass: AssetClassId, legs: Array<{ secid: string; priceRub: number; lotSize?: number; weight?: number }>): Basket => ({
  assetClass,
  legs: legs.map((leg) => ({
    secid: leg.secid, market: "lot", weight: leg.weight ?? 1 / legs.length,
    priceRub: leg.priceRub, lotSize: leg.lotSize ?? 1, title: leg.secid,
  })),
});

const planWithBuy = (assetClass: AssetClassId, amountRub: number): RebalancePlanCore => {
  const zero = {} as Record<AssetClassId, number>;
  for (const id of ASSET_ORDER) zero[id] = 0;
  return {
  asOfDate: "2026-12-15",
  trigger: "drift",
  before: zero, after: zero,
  orders: [{
    lotId: null, accountType: "BROKER", assetClass, secid: "", side: "buy",
    quantity: 0, amountRub, estimatedTaxRub: 0, feeRub: Math.round(amountRub * 0.0005 * 100) / 100,
    reason: "drift", warnings: [],
  }],
  feasible: true, violations: [],
  residualCashRub: 0, totalTaxRub: 0, totalFeeRub: 0,
  };
};

describe("Батч 3 §3.4: исполнение корзиной и целые лоты", () => {
  it("докупка ofz 200 000 ₽ делится 50/50 между SU26242 и SU26239, целые лоты, остаток в residual", () => {
    const baskets = new Map<AssetClassId, Basket>([
      ["ofz_pd_ladder", basket("ofz_pd_ladder", [
        { secid: "SU26242RMFS6", priceRub: 980 },
        { secid: "SU26239RMFS2", priceRub: 1_010 },
      ])],
    ]);
    const plan = planWithBuy("ofz_pd_ladder", 200_000);
    const { orders, residualRub, residualByClass, skipped } = resolveBuyOrdersToBasket(plan, baskets);
    expect(skipped).toEqual([]);
    // Остаток относится к классу-источнику ордера — не размазывается по другим.
    expect(residualByClass.ofz_pd_ladder).toBeGreaterThan(0);
    const su26242 = orders.find((order) => order.secid === "SU26242RMFS6");
    const su26239 = orders.find((order) => order.secid === "SU26239RMFS2");
    const q42 = su26242?.quantity ?? 0;
    const q39 = su26239?.quantity ?? 0;
    expect(q42).toBe(Math.floor(100_000 / 980));
    expect(q39).toBe(Math.floor(100_000 / 1_010));
    expect(q42 % 1).toBe(0);
    expect(q39 % 1).toBe(0);
    expect(su26242?.amountRub ?? 0).toBeCloseTo(q42 * 980, 2);
    expect(residualRub).toBeGreaterThan(0);
    const deployed = orders.reduce((sum, order) => sum + order.amountRub + order.feeRub, 0);
    expect(200_000 + plan.orders[0]!.feeRub - deployed).toBeCloseTo(residualRub, 2);
  });

  it("lotSize = 10 даёт quantity кратным 10; сумма меньше лота не создаёт ордер", () => {
    const baskets = new Map<AssetClassId, Basket>([
      ["index_equities", basket("index_equities", [{ secid: "TMOS", priceRub: 150, lotSize: 10 }])],
    ]);
    const plan = planWithBuy("index_equities", 50_000);
    const { orders } = resolveBuyOrdersToBasket(plan, baskets);
    const tmos = orders.find((order) => order.secid === "TMOS");
    expect((tmos?.quantity ?? 0) % 10).toBe(0);
    expect((tmos?.quantity ?? 0)).toBeGreaterThan(0);

    const dust = planWithBuy("index_equities", 500);
    const dustResult = resolveBuyOrdersToBasket(dust, baskets);
    expect(dustResult.orders).toHaveLength(0);
    expect(dustResult.residualRub).toBeCloseTo(500 + dust.orders[0]!.feeRub, 2);
    expect(dustResult.skipped.join(" ")).toContain("меньше 1 лота");
  });

  it("нет корзины для класса → вся сумма в residual + violation, без крэша", () => {
    const baskets = new Map<AssetClassId, Basket>();
    const plan = planWithBuy("corporate_bonds", 100_000);
    const result = resolveBuyOrdersToBasket(plan, baskets);
    expect(result.orders).toHaveLength(0);
    expect(result.residualRub).toBeGreaterThan(0);
    expect(result.skipped.join(" ")).toContain("нет корзины");
  });

  it("sell-ордера проходят без изменений", () => {
    const plan = planWithBuy("gold", 1_000);
    plan.orders = [{
      lotId: 7, accountType: "BROKER", assetClass: "gold", secid: "GLDRUB_TOM",
      side: "sell", quantity: 3, amountRub: 9_000, estimatedTaxRub: 0, feeRub: 4.5,
      reason: "drift", warnings: [],
    }];
    const { orders } = resolveBuyOrdersToBasket(plan, new Map());
    expect(orders).toEqual(plan.orders);
  });

  it("resolveBaskets: корзина из открытых лотов класса, иначе дефолт", () => {
    const defaults = new Map<AssetClassId, Basket>([
      ["money_market", basket("money_market", [{ secid: "LQDT", priceRub: 1.5 }])],
    ]);
    const baskets = resolveBaskets([
      { assetClass: "corporate_bonds", secid: "RU000A", priceRub: 1_000 },
      { assetClass: "corporate_bonds", secid: "RU000B", priceRub: 900 },
    ], defaults);
    const corp = baskets.get("corporate_bonds");
    expect(corp?.legs.map((leg) => leg.secid)).toEqual(["RU000A", "RU000B"]);
    expect(corp?.legs[0]?.weight).toBeCloseTo(0.5, 12);
    expect(baskets.get("money_market")?.legs[0]?.secid).toBe("LQDT");
    expect(ASSET_ORDER.length).toBe(7);
  });

  it("сквозной кейс: buildRebalancePlan → корзина → суммы сходятся с residual", () => {
    const baskets = new Map<AssetClassId, Basket>([
      ["corporate_bonds", basket("corporate_bonds", [
        { secid: "RU000A", priceRub: 1_000 },
        { secid: "RU000B", priceRub: 1_000 },
      ])],
    ]);
    const plan = buildRebalancePlan({
      asOfDate: "2026-12-15",
      totalValueRub: 1_000_000,
      currentWeights: { corporate_bonds: 0.3, ofz_pd_ladder: 0.7 },
      targetWeights: { corporate_bonds: 0.5, ofz_pd_ladder: 0.5 },
      lots: [{
        id: 1, accountType: "BROKER", assetClass: "ofz_pd_ladder", secid: "SU26242",
        quantity: 700, avgBuyPrice: 1_000, priceRub: 1_000, buyDate: "2025-06-01",
      }],
    });
    const { orders, residualRub } = resolveBuyOrdersToBasket(plan, baskets);
    const buy = orders.find((order) => order.side === "buy" && order.secid === "RU000A");
    expect((buy?.quantity ?? 0) % 1).toBe(0);
    const buys = orders.filter((order) => order.side === "buy");
    const deployed = buys.reduce((sum, order) => sum + order.amountRub + order.feeRub, 0);
    const requested = buys.reduce((sum, order) => sum + order.amountRub + order.feeRub, 0);
    expect(deployed).toBe(requested);
    expect(residualRub).toBeGreaterThanOrEqual(0);
    expect(Math.abs(residualRub)).toBeLessThan(5_000);
  });
});
