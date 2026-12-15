import { describe, expect, it } from "vitest";
import { PRESET_CONTEXT } from "@shared/portfolio-gates-context";
import { solveMinCvar } from "@shared/portfolio-optimizer";
import { boundsVectors, marketDurationVector } from "@shared/portfolio-presets";
import { buildExpectedReturns, muInputsFor, muNetVector } from "@shared/portfolio-mu";
import { ASSET_ORDER } from "@shared/advisor-portfolio";

const muNet = muNetVector(buildExpectedReturns(
  muInputsFor({ horizonYears: 4, piRub: 0.044, keyRatePercent: 14 }),
));
const durations = marketDurationVector();
const bounds = boundsVectors();
const weights = (record: Record<string, number>): number[] =>
  ASSET_ORDER.map((id) => record[id] ?? 0);

describe("portfolio-cvar: LP parity on the 2022 snapshot (§2A.2)", () => {
  it("certifies the optimum and beats the old subgradient value 0.00349", () => {
    const solution = solveMinCvar(
      PRESET_CONTEXT.scenarios, muNet, 0, durations, 1.38, bounds,
    );
    expect(solution.feasible).toBe(true);
    expect(solution.lpGap).toBeLessThanOrEqual(1e-3);
    expect(solution.cvar95).toBeLessThanOrEqual(0.002845 * 1.01);
    expect(solution.cvar95).toBeLessThan(0.003);
    expect(solution.cvar95).toBeLessThan(0.00349);
  });

  it("satisfies active r_req, dMax, maxFxShare and almFloor constraints", () => {
    const options = { maxFxShare: 0.05, almFloor: 0.55 };
    const solution = solveMinCvar(
      PRESET_CONTEXT.scenarios, muNet, 0.11, durations, 0.7, bounds, options,
    );
    expect(solution.feasible).toBe(true);
    expect(solution.lpGap ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(1e-3);
    const w = weights(solution.weights as Record<string, number>);
    expect(w.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 6);
    const duration = w.reduce((sum, value, i) => sum + value * (durations[i] ?? 0), 0);
    const mu = w.reduce((sum, value, i) => sum + value * (muNet[i] ?? 0), 0);
    expect(duration).toBeLessThanOrEqual(0.7 + 1e-6);
    expect(mu).toBeGreaterThanOrEqual(0.11 - 1e-6);
    expect(w[3] ?? 0).toBeLessThanOrEqual(0.05 + 1e-6);
    expect((w[0] ?? 0) + (w[6] ?? 0)).toBeGreaterThanOrEqual(0.55 - 1e-6);
    w.forEach((value, i) => {
      expect(value).toBeGreaterThanOrEqual((bounds.low[i] ?? 0) - 1e-8);
      expect(value).toBeLessThanOrEqual((bounds.high[i] ?? 1) + 1e-8);
    });
  });

  it("returns solverFeasible=false with violations for an unreachable polytope", () => {
    const solution = solveMinCvar(
      PRESET_CONTEXT.scenarios, muNet, 0.5, durations, 0.1, bounds,
    );
    expect(solution.feasible).toBe(false);
    expect(solution.solverFeasible).toBe(false);
    expect(solution.violations.length).toBeGreaterThan(0);
    expect(Number.isNaN(solution.lpGap)).toBe(true);
    // На стандартной коробке G5-строки ни при чём: минимум потерь в коробках ~0 < dTest.
    expect(solution.violations.join(" ")).not.toContain("Стресс G5");
    expect(solution.violations.join(" ")).toContain("r_req");
  });
});
