import express from "express";
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ASSET_ORDER, PLAN_V2_SHARES } from "../../src/shared/advisor-portfolio";
import { applyPortfolioSchema } from "../portfolio-schema";
import type { RiskProfileInput, Weights } from "../../src/shared/portfolio-types";

const holder = vi.hoisted(() => ({ db: null as Database.Database | null }));

vi.mock("../db", () => ({ getDb: () => holder.db }));
vi.mock("../market-history", () => ({ readHistoryRows: () => [], STORED_SERIES_IDS: [] }));

import { registerPortfolioRoutes } from "../portfolio-routes";

const D_STOP = 0.08908314287299463;

const profile: RiskProfileInput = {
  capitalRub: 25_000_000,
  externalCushionRub: 0,
  horizonYears: 4,
  annualNetWithdrawalRub: 0,
  preserveMode: "real",
  expectedInflation: 0.044,
  effectiveTaxRate: 0.13,
  feeDrag: 0.003,
  dTolerance: 0.15,
  dBuffer: 0.02,
  asOfDate: "2026-12-03",
  maxDurationYears: 4,
  maxFxShare: 0.3,
  maxSingleFactorCvarShare: 0.45,
  maxEquityCvarShare: 0.35,
};

const sharesToWeights = (shares: Record<string, number>): Weights => {
  const weights = {} as Weights;
  for (const id of ASSET_ORDER) weights[id] = (shares[id] ?? 0) / 100;
  return weights;
};

/** Fixture v2.4 (60/10/20/5/5/0/0): G1–G7 PASS, G8 UNVERIFIED on the 2022 preset. */
const validWeights = sharesToWeights({
  money_market: 60, ofz_pd_ladder: 10, corporate_bonds: 20, replacement_bonds: 5, gold: 5,
});
const failingWeights = sharesToWeights(PLAN_V2_SHARES as Record<string, number>);

const payload = (overrides: Record<string, unknown> = {}) => ({
  versionLabel: "v-test",
  asOfDate: "2026-12-03",
  anchorKeyRate: 14,
  dStop: D_STOP,
  dBuffer: 0.02,
  profile,
  weights: validWeights,
  gates: { overallStatus: "PASS" },
  ...overrides,
});

async function callRoute(
  app: express.Express,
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

let app: express.Express;
let db: Database.Database;

beforeEach(() => {
  db = new Database(":memory:");
  applyPortfolioSchema(db);
  holder.db = db;
  app = express();
  app.use(express.json());
  registerPortfolioRoutes(app);
});

function seedPolicy(id: number, active: boolean, weights: unknown, prof: unknown = profile): void {
  db.prepare(
    "INSERT INTO policy_versions (id, version_label, approved_at, as_of_date, anchor_key_rate,"
    + " d_stop, d_buffer, profile_json, weights_json, gates_json, is_active)"
    + " VALUES (?, ?, '2026-12-01T00:00:00.000Z', '2026-12-01', 14, ?, 0.02, ?, ?, '{}', ?)",
  ).run(id, `v${id}`, D_STOP, JSON.stringify(prof), JSON.stringify(weights), active ? 1 : 0);
}

describe("portfolio-policy-guard: POST /api/portfolio/policies", () => {
  it("rejects Σw ≠ 1, out-of-bounds weight, INFEASIBLE profile and d_stop mismatch", async () => {
    const badSum = await callRoute(app, "POST", "/api/portfolio/policies", payload({
      weights: { ...validWeights, money_market: 0.55 },
    }));
    expect(badSum.status).toBe(400);
    expect(String(badSum.body.error)).toMatch(/weights_sum/);

    const outOfBounds = await callRoute(app, "POST", "/api/portfolio/policies", payload({
      weights: { ...validWeights, money_market: 0.15, index_equities: 0.45 },
    }));
    expect(outOfBounds.status).toBe(400);
    expect(String(outOfBounds.body.error)).toMatch(/weights_bounds/);

    const infeasibleProfile = {
      ...profile, preserveMode: "target", targetTerminalCapitalRub: 50_000_000,
    };
    const infeasible = await callRoute(app, "POST", "/api/portfolio/policies", payload({
      profile: infeasibleProfile, dStop: 0,
    }));
    expect(infeasible.status).toBe(422);
    expect(String(infeasible.body.error)).toMatch(/profile_infeasible/);

    const mismatch = await callRoute(app, "POST", "/api/portfolio/policies", payload({ dStop: 0.1 }));
    expect(mismatch.status).toBe(400);
    expect(String(mismatch.body.error)).toMatch(/d_stop_mismatch/);

    const count = db.prepare("SELECT COUNT(*) AS n FROM policy_versions").get() as { n: number };
    expect(count.n).toBe(0);
  }, 30_000);

  it("rejects a FAIL portfolio even with forged client gates PASS", async () => {
    const res = await callRoute(app, "POST", "/api/portfolio/policies", payload({
      weights: failingWeights, gates: { overallStatus: "PASS" },
    }));
    expect(res.status).toBe(422);
    expect(String(res.body.error)).toMatch(/gates_failed/);
    const details = res.body.details as { failedGateIds?: string[] };
    expect(details.failedGateIds?.length).toBeGreaterThan(0);
    const count = db.prepare("SELECT COUNT(*) AS n FROM policy_versions").get() as { n: number };
    expect(count.n).toBe(0);
  }, 30_000);

  it("accepts UNVERIFIED (G8 only) and stores the server-computed report", async () => {
    const res = await callRoute(app, "POST", "/api/portfolio/policies", payload({
      gates: { overallStatus: "PASS" },
    }));
    expect(res.status).toBe(201);
    const row = db.prepare("SELECT gates_json, is_active FROM policy_versions").get() as {
      gates_json: string; is_active: number;
    };
    expect(row.is_active).toBe(1);
    const report = JSON.parse(row.gates_json) as { overallStatus: string; gates: { id: string; status: string }[] };
    expect(report.overallStatus).toBe("UNVERIFIED");
    for (const id of ["G1", "G2", "G3", "G4", "G5", "G6", "G7"]) {
      expect(report.gates.find((gate) => gate.id === id)?.status).toBe("PASS");
    }
    expect(report.gates.find((gate) => gate.id === "G8")?.status).toBe("UNVERIFIED");
  }, 30_000);
});

describe("portfolio-policy-guard: PATCH /api/portfolio/policies/:id/activate", () => {
  it("does not activate a policy that fails gates or weights validation", async () => {
    seedPolicy(1, true, validWeights);
    seedPolicy(2, false, failingWeights);
    seedPolicy(3, false, { ...validWeights, money_market: 0.55 });

    const badSum = await callRoute(app, "PATCH", "/api/portfolio/policies/3/activate");
    expect(badSum.status).toBe(400);
    expect(String(badSum.body.error)).toMatch(/weights_sum/);

    const failedGates = await callRoute(app, "PATCH", "/api/portfolio/policies/2/activate");
    expect(failedGates.status).toBe(422);
    expect(String(failedGates.body.error)).toMatch(/gates_failed/);

    const active = db.prepare("SELECT id FROM policy_versions WHERE is_active = 1").all();
    expect(active).toEqual([{ id: 1 }]);
  }, 40_000);

  it("refreshes gates_json on activation and returns 422 for corrupt policy JSON", async () => {
    seedPolicy(1, true, validWeights);
    seedPolicy(2, false, validWeights);
    db.prepare("UPDATE policy_versions SET gates_json = '{}' WHERE id = 2").run();

    const ok = await callRoute(app, "PATCH", "/api/portfolio/policies/2/activate");
    expect(ok.status).toBe(200);
    const row = db.prepare("SELECT gates_json, is_active FROM policy_versions WHERE id = 2").get() as {
      gates_json: string; is_active: number;
    };
    expect(row.is_active).toBe(1);
    const report = JSON.parse(row.gates_json) as { overallStatus: string };
    expect(report.overallStatus).toBe("UNVERIFIED");

    db.prepare(
      "INSERT INTO policy_versions (id, version_label, approved_at, as_of_date, anchor_key_rate,"
      + " d_stop, d_buffer, profile_json, weights_json, gates_json, is_active)"
      + " VALUES (3, 'v3', '2026-12-01T00:00:00.000Z', '2026-12-01', 14, ?, 0.02, ?, 'not-json', '{}', 0)",
    ).run(D_STOP, JSON.stringify(profile));
    const corrupt = await callRoute(app, "PATCH", "/api/portfolio/policies/3/activate");
    expect(corrupt.status).toBe(422);
    expect(String(corrupt.body.error)).toContain("corrupt_policy_json");
    const active = db.prepare("SELECT id FROM policy_versions WHERE is_active = 1").all();
    expect(active).toEqual([{ id: 2 }]);
  }, 30_000);
});
