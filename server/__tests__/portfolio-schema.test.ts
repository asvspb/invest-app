import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { applyPortfolioSchema } from "../portfolio-schema";

const TABLES = ["policy_versions", "portfolio_lots", "portfolio_transactions", "rebalance_confirmations", "portfolio_nav"];

describe("portfolio-schema: idempotent DDL", () => {
  it("creates every ledger table and survives a second apply", () => {
    const db = new Database(":memory:");
    applyPortfolioSchema(db);
    applyPortfolioSchema(db);
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>)
      .map((row) => row.name);
    for (const table of TABLES) expect(names).toContain(table);
    expect(db.prepare("SELECT COUNT(*) AS n FROM portfolio_nav").get()).toEqual({ n: 0 });
    db.close();
  });

  it("keeps the NAV primary key and the confirmation idempotency key", () => {
    const db = new Database(":memory:");
    applyPortfolioSchema(db);
    const navInfo = db.prepare("PRAGMA table_info(portfolio_nav)").all() as Array<{ name: string; pk: number }>;
    expect(navInfo.find((column) => column.name === "as_of_date")?.pk).toBe(1);
    const confirmationInfo = db.prepare("PRAGMA table_info(rebalance_confirmations)").all() as Array<{ name: string; pk: number }>;
    expect(confirmationInfo.find((column) => column.name === "plan_id")?.pk).toBe(1);
    db.close();
  });
});
