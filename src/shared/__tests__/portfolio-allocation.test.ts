import { describe, expect, it } from "vitest";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import { optimizerAllocation, weightsToAllocation, type Bounds } from "@shared/portfolio-optimizer";
import { WEIGHT_BOUNDS, boundsVectors } from "@shared/portfolio-presets";
import { evaluateGates, type GateInputs } from "@shared/portfolio-gates";
import type { OptimizerResult, Weights } from "@shared/portfolio-types";

describe("portfolio-optimizer: constraint-aware rounding (§2.5)", () => {
  const equalWeights = (): Weights => {
    const weights = {} as Weights;
    for (const id of ASSET_ORDER) weights[id] = 1 / ASSET_ORDER.length;
    return weights;
  };
  const weightsOf = (shares: number[]): Weights => {
    const weights = {} as Weights;
    ASSET_ORDER.forEach((id, i) => { weights[id] = shares[i] ?? 0; });
    return weights;
  };
  const percents = (allocation: Record<string, number>): number[] =>
    ASSET_ORDER.map((id) => allocation[id] ?? 0);
  const gateInputs = (
    weights: Weights,
    muNet: number[],
    durations: number[],
    rReqNetNom: number,
    dMax: number,
  ): GateInputs => {
    const duration = ASSET_ORDER.reduce(
      (sum, id, i) => sum + (weights[id] ?? 0) * (durations[i] ?? 0), 0,
    );
    const expectedNetReturn = ASSET_ORDER.reduce(
      (sum, id, i) => sum + (weights[id] ?? 0) * (muNet[i] ?? 0), 0,
    );
    return {
      weights,
      bounds: WEIGHT_BOUNDS,
      portfolioDuration: duration,
      maxDurationYears: dMax,
      fxShare: weights.replacement_bonds,
      maxFxShare: 0.3,
      maxFactorCvarShare: 0,
      maxSingleFactorCvarShare: 0.45,
      equityCvarShare: 0,
      maxEquityCvarShare: 0.35,
      expectedNetReturn,
      rReqNetNom,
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
        portfolioDuration: duration, maxFactorCvarShare: 0, equityCvarShare: 0,
      },
    };
  };

  it("clamps whole percents to custom bounds and keeps Σ = 100", () => {
    const bounds: Bounds = {
      low: [0.1, 0, 0, 0, 0, 0, 0],
      high: [0.2, 0.5, 0.3, 0.2, 0.2, 0.3, 0.15],
    };
    const allocation = weightsToAllocation(
      weightsOf([0.095, 0.305, 0.3, 0.1, 0.1, 0.1, 0]),
      { bounds },
    );
    const values = percents(allocation);
    expect(values.reduce((sum, value) => sum + value, 0)).toBe(100);
    expect(values[0]).toBeGreaterThanOrEqual(10);
    expect(values[0]).toBeLessThanOrEqual(20);
    expect(values[1]).toBeGreaterThanOrEqual(0);
    expect(values[1]).toBeLessThanOrEqual(50);
  });

  it("repairs an active duration constraint by deterministic ±1 p.p. swaps and G1 passes", () => {
    const durations = [0, 5, 3, 2, 0, 0, 0];
    const muNet = [0.1, 0.08, 0.11, 0.09, 0.07, 0.12, 0.06];
    const dMax = 1.4995;
    // Exact duration = 1.4995; largest remainder would give OFZ 20 % → 1.5 > dMax.
    const weights = weightsOf([0.3001, 0.1999, 0.1, 0.1, 0.1, 0.1, 0.1]);
    const allocation = weightsToAllocation(weights, {
      bounds: boundsVectors(), durations, dMax, muNet, rReqNetNom: 0,
    });
    const values = percents(allocation);
    expect(values.reduce((sum, value) => sum + value, 0)).toBe(100);
    const duration = values.reduce((sum, value, i) => sum + (value / 100) * (durations[i] ?? 0), 0);
    expect(duration).toBeLessThanOrEqual(dMax + 1e-9);
    const rounded = {} as Weights;
    ASSET_ORDER.forEach((id, i) => { rounded[id] = (values[i] ?? 0) / 100; });
    const report = evaluateGates(gateInputs(rounded, muNet, durations, 0, dMax));
    expect(report.gates.find((gate) => gate.id === "G1")?.status).toBe("PASS");
    expect(report.gates.find((gate) => gate.id === "G2")?.status).toBe("PASS");
  });

  it("repairs an active required-return constraint and G2 passes", () => {
    const muNet = [0.05, 0.05, 0.05, 0.05, 0.05, 0.10, 0.05];
    const rReqNetNom = 0.060001;
    // Exact μ = 0.060005; rounding equity 20.01 % → 20 % drops μ below r_req.
    const weights = weightsOf([0.3, 0.3, 0.1999, 0, 0, 0.2001, 0]);
    const allocation = weightsToAllocation(weights, {
      bounds: boundsVectors(), muNet, rReqNetNom,
    });
    const values = percents(allocation);
    expect(values.reduce((sum, value) => sum + value, 0)).toBe(100);
    const mu = values.reduce((sum, value, i) => sum + (value / 100) * (muNet[i] ?? 0), 0);
    expect(mu).toBeGreaterThanOrEqual(rReqNetNom - 1e-9);
    const rounded = {} as Weights;
    ASSET_ORDER.forEach((id, i) => { rounded[id] = (values[i] ?? 0) / 100; });
    const report = evaluateGates(gateInputs(rounded, muNet, [0, 0, 0, 0, 0, 0, 0], rReqNetNom, 1));
    expect(report.gates.find((gate) => gate.id === "G2")?.status).toBe("PASS");
  });

  it("returns null from optimizerAllocation when boundaries make constraints unreachable", () => {
    const option: OptimizerResult = {
      method: "ERC", weights: equalWeights(), bandLow: equalWeights(),
      bandHigh: equalWeights(), expectedNetReturn: 0.1, worstStressLoss: 0.1,
      feasible: true, solverFeasible: true, allGatesPassed: true,
      roleNoteRu: "", violations: [], pinnedShare: 0, cornered: false,
    };
    const constraints = {
      bounds: { low: [0.1, 0, 0, 0, 0, 0, 0], high: [1, 1, 1, 1, 1, 1, 1] },
      durations: [10, 0, 0, 0, 0, 0, 0],
      dMax: 0.5,
    };
    expect(optimizerAllocation(option, constraints)).toBeNull();
  });
});
