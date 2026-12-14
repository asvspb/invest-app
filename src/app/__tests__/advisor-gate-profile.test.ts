import { describe, expect, it } from "vitest";
import { ASSET_ORDER, PLAN_V2_SHARES } from "@shared/advisor-portfolio";
import { runGates } from "@shared/portfolio-gates-run";
import { optimizerAllocation } from "@shared/portfolio-optimizer";
import type { AdvisorInputs } from "@shared/advisor-types";
import type { Weights } from "@shared/portfolio-types";
import { buildCvarConstraints, buildProfile } from "../components/advisor-gate-profile";

const inputs: AdvisorInputs = {
  capitalRub: 25_000_000,
  horizonYears: 4,
  annualNetWithdrawalRub: 0,
  preserveMode: "real",
  externalCushionRub: 0,
  stopPercent: -15,
  keyRatePercent: 14,
  maxKeyRateOfYearPercent: 14,
  requestedYieldPercent: 0,
  targetCapitalRub: 0,
};

const weights = Object.fromEntries(
  ASSET_ORDER.map((id) => [id, (PLAN_V2_SHARES[id] ?? 0) / 100]),
) as Weights;

describe("advisor-gate-profile: buildCvarConstraints (FIX NOW #1)", () => {
  it("собирает те же ограничения CVAR и передаёт их в округление", () => {
    const profile = buildProfile(inputs);
    const constraints = buildCvarConstraints(profile, inputs.keyRatePercent);
    expect(constraints.durations).toHaveLength(ASSET_ORDER.length);
    expect(constraints.muNet).toHaveLength(ASSET_ORDER.length);
    expect(constraints.dMax).toBeGreaterThan(0);
    expect(constraints.rReqNetNom).toBeGreaterThan(0);

    const gates = runGates({
      mode: "express",
      weights,
      profile,
      keyRatePercent: inputs.keyRatePercent,
    });
    const cvar = gates.options.find((option) => option.method === "CVAR");
    const allocation = optimizerAllocation(cvar, constraints);
    expect(allocation).not.toBeNull();
    if (!allocation) return;
    const percent = ASSET_ORDER.map((id) => (allocation[id] ?? 0) / 100);
    const duration = percent.reduce(
      (sum, value, i) => sum + value * (constraints.durations?.[i] ?? 0),
      0,
    );
    const mu = percent.reduce(
      (sum, value, i) => sum + value * (constraints.muNet?.[i] ?? 0),
      0,
    );
    expect(duration).toBeLessThanOrEqual((constraints.dMax ?? 0) + 1e-9);
    expect(mu).toBeGreaterThanOrEqual((constraints.rReqNetNom ?? 0) - 1e-9);
  }, 15_000);
});
