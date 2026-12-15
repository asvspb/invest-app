import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { applyPortfolioSchema } from "../portfolio-schema";
import {
  confirmRebalance,
  type Representative,
} from "../portfolio-rebalance-confirm";
import { StoreError } from "../portfolio-errors";
import { createLot } from "../portfolio-store";

let db: Database.Database;

function seedPolicy(id: number, active: boolean): void {
  db.prepare(
    "INSERT INTO policy_versions (id, version_label, approved_at, as_of_date, anchor_key_rate,"
    + " d_stop, d_buffer, profile_json, weights_json, gates_json, is_active)"
    + " VALUES (?, ?, '2026-12-01T00:00:00.000Z', '2026-12-01', 14, 0.125, 0.02, '{}', '{}', '{}', ?)",
  ).run(id, `v${id}`, active ? 1 : 0);
}

const reps = (): Map<string, Representative> => new Map([
  ["corporate_bonds", { secid: "RU000A105A95", title: "Корп", priceRub: 1_000 }],
]);

beforeEach(() => {
  db = new Database(":memory:");
  applyPortfolioSchema(db);
  seedPolicy(1, true);
  seedPolicy(2, false);
});

describe("portfolio-rebalance: confirm", () => {
  it("applies a sell, writes a linked transaction and records the plan", () => {
    const lot = createLot(db, {
      accountType: "IIS3", assetClass: "ofz_pd_ladder", secid: "SU26242RMFS6",
      title: "ОФЗ", quantity: 100, avgBuyPrice: 900, buyDate: "2025-12-01",
    });
    confirmRebalance(db, {
      planId: "plan-1", policyVersionId: 1, today: "2026-12-04",
      representatives: reps(),
      orders: [{
        lotId: lot.id, accountType: "IIS3", assetClass: "ofz_pd_ladder", secid: lot.secid,
        side: "sell", quantity: 40, amountRub: 40_000, estimatedTaxRub: 0, feeRub: 20,
        reason: "drift", warnings: [],
      }],
    });
    const updated = db.prepare("SELECT quantity, status FROM portfolio_lots WHERE id = ?").get(lot.id) as { quantity: number; status: string };
    expect(updated).toEqual({ quantity: 60, status: "open" });
    const tx = db.prepare("SELECT lot_id, secid, kind, quantity FROM portfolio_transactions").get() as Record<string, unknown>;
    expect(tx).toMatchObject({ lot_id: lot.id, secid: lot.secid, kind: "sell", quantity: 40 });
    expect(db.prepare("SELECT plan_id FROM rebalance_confirmations").get()).toEqual({ plan_id: "plan-1" });
  });

  it("creates the bought lot and links it in the journal", () => {
    confirmRebalance(db, {
      planId: "plan-buy", policyVersionId: 1, today: "2026-12-04", representatives: reps(),
      orders: [{
        lotId: null, accountType: "BROKER", assetClass: "corporate_bonds", secid: "",
        side: "buy", quantity: 0, amountRub: 100_000, estimatedTaxRub: 0, feeRub: 50,
        reason: "drift", warnings: [],
      }],
    });
    const lot = db.prepare("SELECT id, secid, quantity FROM portfolio_lots").get() as { id: number; secid: string; quantity: number };
    expect(lot.secid).toBe("RU000A105A95");
    expect(lot.quantity).toBeCloseTo(100, 6);
    const tx = db.prepare("SELECT lot_id, secid, quantity, kind FROM portfolio_transactions").get() as Record<string, unknown>;
    expect(tx).toMatchObject({ lot_id: lot.id, secid: "RU000A105A95", kind: "buy" });
  });

  it("rejects duplicates, policy changes and oversized sells", () => {
    const lot = createLot(db, {
      accountType: "IIS3", assetClass: "ofz_pd_ladder", secid: "SU26242RMFS6",
      title: "ОФЗ", quantity: 100, avgBuyPrice: 900, buyDate: "2025-12-01",
    });
    const base = {
      planId: "dup", policyVersionId: 1, today: "2026-12-04", representatives: reps(),
      orders: [{
        lotId: lot.id, accountType: "IIS3" as const, assetClass: "ofz_pd_ladder" as const,
        secid: lot.secid, side: "sell" as const, quantity: 10, amountRub: 10_000,
        estimatedTaxRub: 0, feeRub: 0, reason: "drift" as const, warnings: [],
      }],
    };
    confirmRebalance(db, base);
    expect(() => confirmRebalance(db, base)).toThrowError(StoreError);
    expect(() => confirmRebalance(db, { ...base, planId: "p2", policyVersionId: 2 }))
      .toThrowError(/policy changed/);
    expect(() => confirmRebalance(db, {
      ...base, planId: "p3",
      orders: [{ ...base.orders[0]!, quantity: 999 }],
    })).toThrowError(/exceeds/);
  });
});
