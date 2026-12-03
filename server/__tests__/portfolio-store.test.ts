import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { applyPortfolioSchema } from "../portfolio-schema";
import {
  StoreError,
  approvePolicy,
  closeLot,
  createLot,
  createTransaction,
  listLots,
  listTransactions,
  updateLot,
  type PolicyInput,
} from "../portfolio-store";

let db: Database.Database;

const policy = (label: string): PolicyInput => ({
  versionLabel: label,
  asOfDate: "2026-12-02",
  anchorKeyRate: 14,
  dStop: 0.125,
  dBuffer: 0.02,
  profile: { capitalRub: 25_000_000 },
  weights: { money_market: 0.06 },
  gates: { overallStatus: "FAIL" },
});

const lotInput = () => ({
  accountType: "IIS3",
  assetClass: "ofz_pd_ladder",
  secid: "SU26242RMFS6",
  title: "ОФЗ 26242",
  quantity: 100,
  avgBuyPrice: 980.5,
  buyDate: "2026-06-01",
  maturityDate: "2029-08-29",
});

const lot = () => createLot(db, lotInput());

beforeEach(() => {
  db = new Database(":memory:");
  applyPortfolioSchema(db);
});

describe("portfolio-store: policies", () => {
  it("keeps exactly one active version when a new policy is approved", () => {
    approvePolicy(db, policy("v2.2"));
    approvePolicy(db, policy("v3.0"));
    const rows = db.prepare("SELECT version_label, is_active FROM policy_versions ORDER BY id").all();
    expect(rows).toEqual([
      { version_label: "v2.2", is_active: 0 },
      { version_label: "v3.0", is_active: 1 },
    ]);
  });

  it("rejects duplicate labels and invalid payloads", () => {
    approvePolicy(db, policy("v2.2"));
    expect(() => approvePolicy(db, policy("v2.2"))).toThrowError(StoreError);
    expect(() => approvePolicy(db, { ...policy("v3"), weights: null })).toThrowError(/weights/);
    expect(() => approvePolicy(db, { ...policy("v3"), weights: [] })).toThrowError(/weights/);
    expect(() => approvePolicy(db, { ...policy("v3"), dStop: Number.NaN })).toThrowError(/d_stop/);
  });
});

describe("portfolio-store: lots", () => {
  it("creates an open lot and validates the account", () => {
    const created = lot();
    expect(created.status).toBe("open");
    expect(created.quantity).toBe(100);
    expect(() => createLot(db, { ...lotInput(), accountType: "CASH" })).toThrowError(/account_type/);
    expect(() => createLot(db, { ...lotInput(), quantity: 0 })).toThrowError(/quantity/);
    expect(() => createLot(db, { ...lotInput(), buyDate: "01.06.2026" })).toThrowError(/buy_date/);
    expect(() => createLot(db, { ...lotInput(), assetClass: "ofz_typo" })).toThrowError(/asset_class/);
    expect(() => createLot(db, { ...lotInput(), maturityDate: "29.08.2029" })).toThrowError(/maturity_date/);
    expect(() => createLot(db, { ...lotInput(), faceValue: Number.NaN })).toThrowError(/face_value/);
  });

  it("clears nullable fields via PATCH and never reopens a closed lot", () => {
    const created = createLot(db, { ...lotInput(), notes: "keep", offerDate: "2027-01-15" });
    const cleared = updateLot(db, created.id, { notes: null, offerDate: null, maturityDate: null });
    expect(cleared.notes).toBeNull();
    expect(cleared.offer_date).toBeNull();
    expect(cleared.maturity_date).toBeNull();
    const closed = updateLot(db, created.id, { status: "closed" });
    expect(closed.status).toBe("closed");
    expect(() => updateLot(db, created.id, { status: "closed" })).toThrowError(/already closed/);
  });

  it("soft-closes a lot and records the reason in transactions", () => {
    const created = lot();
    const closed = closeLot(db, created.id, "sold to rebalance");
    expect(closed.status).toBe("closed");
    expect(listLots(db)).toHaveLength(1);
    const transactions = listTransactions(db);
    expect(transactions).toHaveLength(1);
    expect(transactions[0]?.kind).toBe("sell");
    expect(transactions[0]?.reason).toBe("sold to rebalance");
    expect(transactions[0]?.lot_id).toBe(created.id);
    expect(() => closeLot(db, created.id, "again")).toThrowError(/already closed/);
  });
});

describe("portfolio-store: transactions", () => {
  it("rejects unknown kinds and stores a coupon", () => {
    expect(() => createTransaction(db, {
      kind: "dividend", accountType: "BROKER", secid: "SBER", quantity: 1, amountRub: 10,
    })).toThrowError(/kind/);
    expect(() => createTransaction(db, {
      kind: "coupon", accountType: "BROKER", secid: "SBER", quantity: 1, amountRub: 10,
      taxRub: Number.NaN,
    })).toThrowError(/tax_rub/);
    const row = createTransaction(db, {
      kind: "coupon", accountType: "BROKER", secid: "SU26242RMFS6",
      quantity: 100, amountRub: 1_500, taxRub: 195,
    });
    expect(row.tax_rub).toBe(195);
    expect(listTransactions(db)).toHaveLength(1);
  });
});
