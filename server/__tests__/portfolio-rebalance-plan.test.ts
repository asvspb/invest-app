import express from "express";
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyPortfolioSchema } from "../portfolio-schema";
import {
  clearPlanSnapshots,
  computeLotsHash,
  PLAN_TTL_MS,
  savePlanSnapshot,
} from "../portfolio-plan-cache";
import type { RebalanceOrder } from "../../src/shared/portfolio-rebalance";

const holder = vi.hoisted(() => ({
  db: null as Database.Database | null,
  gatesStatus: "PASS" as string,
}));

vi.mock("../db", () => ({ getDb: () => holder.db }));
vi.mock("../market-history", () => ({ readHistoryRows: () => [], STORED_SERIES_IDS: [] }));
vi.mock("../portfolio-valuation", () => ({
  getValuation: async () => ({
    lots: [{ lotId: 1, priceRub: 1_000 }],
    byClass: {
      corporate_bonds: { share: 1 },
    },
    totals: { marketValueRub: 100_000 },
  }),
}));
vi.mock("../portfolio-prices", () => ({
  fetchSecurityQuote: async (secid: string) => (
    secid === "SU26242RMFS6"
      ? { shortName: "ОФЗ 26242", price: 100, faceValue: 1_000, lotSize: 1 }
      : secid === "LQDT"
        ? { shortName: "LQDT", price: 1.5, faceValue: 1, lotSize: 1 }
        : null
  ),
}));
vi.mock("../../src/shared/portfolio-gates-run", () => ({
  runGates: () => ({
    report: { overallStatus: holder.gatesStatus, gates: [] },
    options: [],
    thresholds: { dCapacity: 0.1, dTolerance: 0.15, dTest: 0.08, feasibility: "ACHIEVABLE_RISK_FREE" },
    bootstrapLabel: "",
  }),
}));

import { registerPortfolioRebalanceRoutes } from "../portfolio-rebalance";

const profile = {
  capitalRub: 25_000_000, externalCushionRub: 0, horizonYears: 4, annualNetWithdrawalRub: 0,
  preserveMode: "real", expectedInflation: 0.044, effectiveTaxRate: 0.13, feeDrag: 0.003,
  dTolerance: 0.15, dBuffer: 0.02, asOfDate: "2026-12-03", maxDurationYears: 4,
  maxFxShare: 0.3, maxSingleFactorCvarShare: 0.45, maxEquityCvarShare: 0.35,
};

let db: Database.Database;
let app: express.Express;

function seedPolicy(): void {
  db.prepare(
    "INSERT INTO policy_versions (id, version_label, approved_at, as_of_date, anchor_key_rate,"
    + " d_stop, d_buffer, profile_json, weights_json, gates_json, is_active)"
    + " VALUES (1, 'v1', '2026-12-01T00:00:00.000Z', '2026-12-01', 14, 0.089, 0.02, ?, ?, '{}', 1)",
  ).run(
    JSON.stringify(profile),
    JSON.stringify({ ofz_pd_ladder: 0.4, corporate_bonds: 0.6 }),
  );
}

async function callRoute(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const srv = app.listen(0);
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  try {
    const resp = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const parsed = (await resp.json()) as Record<string, unknown>;
    return { status: resp.status, body: parsed };
  } finally {
    srv.close();
  }
}

beforeEach(() => {
  clearPlanSnapshots();
  holder.gatesStatus = "PASS";
  db = new Database(":memory:");
  applyPortfolioSchema(db);
  holder.db = db;
  seedPolicy();
  db.prepare(
    "INSERT INTO portfolio_lots (id, account_type, asset_class, secid, title, quantity,"
    + " avg_buy_price, buy_date, status) VALUES (1, 'BROKER', 'corporate_bonds', 'RU000A',"
    + " 'Корп', 100, 1000, '2025-06-01', 'open')",
  ).run();
  app = express();
  app.use(express.json());
  registerPortfolioRebalanceRoutes(app);
});

/** Builds a real GET plan with ?cashRub and returns the server response. */
async function fetchPlan(query = ""): Promise<{
  status: number;
  body: Record<string, unknown>;
}> {
  return callRoute("GET", `/api/portfolio/rebalance-plan${query}`);
}

function ordersOf(body: Record<string, unknown>): RebalanceOrder[] {
  return body.orders as RebalanceOrder[];
}

describe("portfolio-rebalance: GET plan snapshot and cashRub (§2.4)", () => {
  it("rejects invalid cashRub (negative, NaN)", async () => {
    expect((await fetchPlan("?cashRub=-1")).status).toBe(400);
    expect((await fetchPlan("?cashRub=abc")).status).toBe(400);
  });

  it("cashRub > 0 uses Level A (cash_flow) before sells and returns residual/cash fields", async () => {
    const res = await fetchPlan("?cashRub=50000");
    expect(res.status).toBe(200);
    const orders = ordersOf(res.body);
    const cashOrder = orders.find((order) => order.reason === "cash_flow");
    expect(cashOrder).toBeDefined();
    expect(cashOrder?.side).toBe("buy");
    expect(cashOrder?.amountRub).toBeGreaterThan(0);
    expect(typeof res.body.residualCashRub).toBe("number");
    expect(typeof res.body.totalTaxRub).toBe("number");
    expect(typeof res.body.totalFeeRub).toBe("number");
    const sum = Object.values(res.body.after as Record<string, number>)
      .reduce((acc, value) => acc + value, 0);
    expect(Math.abs(sum - 1)).toBeLessThan(1e-6);
  });
});

describe("portfolio-rebalance: POST confirm verifies the server snapshot", () => {
  it("confirms with server snapshot orders and rejects tampered orders with 409", async () => {
    const plan = await fetchPlan();
    expect(plan.status).toBe(200);
    const planId = String(plan.body.planId);
    const orders = ordersOf(plan.body);
    expect(orders.length).toBeGreaterThan(0);

    const tampered = orders.map((order, index) => (
      index === 0 ? { ...order, amountRub: order.amountRub + 5 } : order
    ));
    const bad = await callRoute("POST", "/api/portfolio/rebalance/confirm", {
      planId, policyVersionId: 1, orders: tampered,
    });
    expect(bad.status).toBe(409);
    expect(bad.body.error).toBe("orders_mismatch");

    const ok = await callRoute("POST", "/api/portfolio/rebalance/confirm", {
      planId, policyVersionId: 1, orders,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.confirmed).toBe(true);

    // Snapshot is consumed: replay returns plan_expired_or_unknown.
    const replay = await callRoute("POST", "/api/portfolio/rebalance/confirm", {
      planId, policyVersionId: 1, orders,
    });
    expect(replay.status).toBe(409);
    expect(replay.body.error).toBe("plan_expired_or_unknown");
  });

  it("rejects unknown, expired, state-changed and FAIL-gates plans", async () => {
    const unknown = await callRoute("POST", "/api/portfolio/rebalance/confirm", {
      planId: "unknown", policyVersionId: 1, orders: [],
    });
    expect(unknown.status).toBe(409);
    expect(unknown.body.error).toBe("plan_expired_or_unknown");

    const plan = await fetchPlan();
    const planId = String(plan.body.planId);
    const orders = ordersOf(plan.body);

    // Lot quantity changed after the plan was built.
    db.prepare("UPDATE portfolio_lots SET quantity = 99 WHERE id = 1").run();
    const stale = await callRoute("POST", "/api/portfolio/rebalance/confirm", {
      planId, policyVersionId: 1, orders,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe("portfolio_state_changed");

    // Expired snapshot.
    const expiredId = "expired-plan";
    savePlanSnapshot({
      planId: expiredId, createdAt: Date.now() - PLAN_TTL_MS - 1,
      policyVersionId: 1, lotsHash: computeLotsHash(
        db.prepare("SELECT id, quantity, status, avg_buy_price FROM portfolio_lots WHERE status = 'open'").all() as {
          id: number; quantity: number; status: string; avg_buy_price: number;
        }[],
        1,
      ),
      orders, gatesAfterStatus: "PASS", feasible: true,
    });
    const expired = await callRoute("POST", "/api/portfolio/rebalance/confirm", {
      planId: expiredId, policyVersionId: 1, orders,
    });
    expect(expired.status).toBe(409);
    expect(expired.body.error).toBe("plan_expired_or_unknown");

    // Gates after plan FAIL.
    holder.gatesStatus = "FAIL";
    const failedPlan = await fetchPlan();
    expect(failedPlan.status).toBe(200);
    const failed = await callRoute("POST", "/api/portfolio/rebalance/confirm", {
      planId: String(failedPlan.body.planId), policyVersionId: 1,
      orders: ordersOf(failedPlan.body),
    });
    expect(failed.status).toBe(422);
    expect(failed.body.error).toBe("plan_gates_failed");
  });
});
