import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { applyPortfolioSchema } from "../portfolio-schema";
import { buildNavForDate, storeNavPoint } from "../portfolio-nav";

let db: Database.Database;

const valuation = (value: number, stale = false) => ({
  totals: { marketValueRub: value },
  stale,
});

function tx(ts: string, kind: "deposit_in" | "withdraw", amount: number): void {
  db.prepare(
    "INSERT INTO portfolio_transactions (lot_id, ts, kind, account_type, secid, quantity,"
    + " amount_rub, tax_rub, fee_rub, reason) VALUES (NULL, ?, ?, 'BROKER', 'CASH', 1, ?, 0, 0, 'test')",
  ).run(ts, kind, amount);
}

beforeEach(() => {
  db = new Database(":memory:");
  applyPortfolioSchema(db);
});

describe("portfolio-nav: flows", () => {
  it("assigns transactions to the MSK date and uses absolute amounts", () => {
    // 2026-12-03 21:15 UTC = 2026-12-04 00:15 MSK
    tx("2026-12-03T21:15:00.000Z", "deposit_in", 50_000);
    tx("2026-12-04T10:00:00.000Z", "withdraw", -30_000);
    const result = buildNavForDate(db, "2026-12-04", valuation(1_000_000));
    expect(result.point?.externalFlowRub).toBeCloseTo(20_000, 6);
  });

  it("does not inflate the index when a deposit arrives on day two", () => {
    storeNavPoint(db, {
      asOfDate: "2026-12-03", totalValueRub: 100_000, externalFlowRub: 0,
      totalReturnIndex: 1, hwmPeak: 1, drawdown: 0,
      daysBelowDTest: 0, daysBelowDStop: 0, valuationStale: false,
    });
    tx("2026-12-04T10:00:00.000Z", "deposit_in", 50_000);
    const result = buildNavForDate(db, "2026-12-04", valuation(150_000));
    expect(result.point?.totalReturnIndex).toBeCloseTo(1, 10);
    expect(result.point?.hwmPeak).toBeCloseTo(1, 10);
  });
});

describe("portfolio-nav: HWM floor and stale days", () => {
  it("never lowers the historical HWM on a recompute", () => {
    storeNavPoint(db, {
      asOfDate: "2026-12-01", totalValueRub: 120_000, externalFlowRub: 0,
      totalReturnIndex: 1.2, hwmPeak: 1.2, drawdown: 0,
      daysBelowDTest: 0, daysBelowDStop: 0, valuationStale: false,
    });
    storeNavPoint(db, {
      asOfDate: "2026-12-03", totalValueRub: 110_000, externalFlowRub: 0,
      totalReturnIndex: 1.1, hwmPeak: 1.2, drawdown: 1 - 1.1 / 1.2,
      daysBelowDTest: 0, daysBelowDStop: 0, valuationStale: false,
    });
    const result = buildNavForDate(db, "2026-12-04", valuation(110_000));
    expect(result.point?.hwmPeak).toBeCloseTo(1.2, 10);
    expect(result.point?.drawdown).toBeCloseTo(1 - 1.1 / 1.2, 10);
  });

  it("does not move TR or counters on a stale valuation", () => {
    storeNavPoint(db, {
      asOfDate: "2026-12-03", totalValueRub: 100_000, externalFlowRub: 0,
      totalReturnIndex: 0.95, hwmPeak: 1, drawdown: 0.05,
      daysBelowDTest: 1, daysBelowDStop: 0, valuationStale: false,
    });
    const result = buildNavForDate(db, "2026-12-04", valuation(100_000, true));
    expect(result.point?.totalReturnIndex).toBe(0.95);
    expect(result.point?.daysBelowDTest).toBe(1);
    expect(result.point?.valuationStale).toBe(true);
  });

  it("skips an empty portfolio instead of storing NAV = 0", () => {
    const result = buildNavForDate(db, "2026-12-04", valuation(0));
    expect(result.skipped).toBe("empty_portfolio");
    expect(result.point).toBeNull();
    expect(db.prepare("SELECT COUNT(*) AS n FROM portfolio_nav").get()).toEqual({ n: 0 });
  });
});

describe("portfolio-nav: stale recompute keeps HWM", () => {
  it("does not lower the historical peak when today is recomputed as stale", () => {
    storeNavPoint(db, {
      asOfDate: "2026-12-03", totalValueRub: 105_000, externalFlowRub: 0,
      totalReturnIndex: 1.05, hwmPeak: 1.05, drawdown: 0,
      daysBelowDTest: 0, daysBelowDStop: 0, valuationStale: false,
    });
    storeNavPoint(db, {
      asOfDate: "2026-12-04", totalValueRub: 120_000, externalFlowRub: 0,
      totalReturnIndex: 1.2, hwmPeak: 1.2, drawdown: 0,
      daysBelowDTest: 0, daysBelowDStop: 0, valuationStale: false,
    });
    const result = buildNavForDate(db, "2026-12-04", valuation(110_000, true));
    expect(result.point?.valuationStale).toBe(true);
    expect(result.point?.hwmPeak).toBeCloseTo(1.2, 10);
  });
});
