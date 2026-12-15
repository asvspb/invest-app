/**
 * @fileoverview Server-side policy validation before save/activation (Batch 1 §2.1).
 * Never trusts client gates: re-derives the risk profile and re-runs G1–G8 on server data.
 */

import { StoreError } from "./portfolio-errors";
import { requirePolicyProfile, requirePolicyWeights } from "./portfolio-validate";
import { readHistoryRows } from "./market-history";
import { assembleHistoryMatrix, buildPresetFallback } from "./history-matrix";
import { WEIGHT_BOUNDS, boundsVectors } from "../src/shared/portfolio-presets";
import { deriveRiskProfile } from "../src/shared/portfolio-profile";
import {
  buildExpectedReturns,
  muInputsFor,
  muNetVector,
  riskFreeForwardNet,
} from "../src/shared/portfolio-mu";
import { maxOverCappedSimplex } from "../src/shared/portfolio-optimizer";
import { runGates, type GatesHistory } from "../src/shared/portfolio-gates-run";
import type { CanonicalStressReport } from "../src/shared/portfolio-types";

const D_STOP_TOL = 1e-4;

export interface PolicyGuardInput {
  weights: unknown;
  profile: unknown;
  anchorKeyRate: number;
  dStop: number;
  dBuffer: number;
  history?: GatesHistory | null;
}

function mskToday(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

/** Server-side history for gate re-evaluation; falls back to the embedded 2022 preset. */
export function loadPolicyHistory(): GatesHistory {
  return assembleHistoryMatrix(readHistoryRows(), buildPresetFallback(), {
    today: mskToday(),
    days: 1250,
  });
}

/** Validates weights/profile/gates; returns the server canonical report or throws StoreError. */
export function validatePolicyForActivation(input: PolicyGuardInput): CanonicalStressReport {
  if (typeof input.anchorKeyRate !== "number" || !Number.isFinite(input.anchorKeyRate)) {
    throw new StoreError(400, "invalid_key_rate");
  }
  if (typeof input.dStop !== "number" || !Number.isFinite(input.dStop)) {
    throw new StoreError(400, "invalid_d_stop");
  }
  if (typeof input.dBuffer !== "number" || !Number.isFinite(input.dBuffer)) {
    throw new StoreError(400, "invalid_d_buffer");
  }
  const weights = requirePolicyWeights(input.weights, WEIGHT_BOUNDS);
  const profile = requirePolicyProfile(input.profile, mskToday());

  const muInputs = muInputsFor({
    horizonYears: profile.horizonYears,
    piRub: profile.expectedInflation,
    keyRatePercent: input.anchorKeyRate,
  });
  const muNet = muNetVector(buildExpectedReturns(muInputs));
  const muEff = muNet.map((value) => value - profile.feeDrag);
  const riskFreeNet = riskFreeForwardNet(muInputs);
  const maxFeasibleNet = maxOverCappedSimplex(muEff, boundsVectors());
  const derived = deriveRiskProfile(profile, riskFreeNet, maxFeasibleNet);
  if (derived.feasibility === "INFEASIBLE") {
    throw new StoreError(422, "profile_infeasible: требуемая доходность недостижима в границах");
  }
  if (Math.abs(input.dStop - derived.dStop) > D_STOP_TOL) {
    throw new StoreError(400, `d_stop_mismatch: expected ${derived.dStop.toFixed(6)}`);
  }

  const result = runGates({
    mode: "express",
    weights,
    profile,
    keyRatePercent: input.anchorKeyRate,
    history: input.history ?? null,
  });
  if (result.report.overallStatus === "FAIL") {
    const failedGateIds = result.report.gates
      .filter((gate) => gate.status === "FAIL")
      .map((gate) => gate.id);
    throw new StoreError(422, `gates_failed: ${failedGateIds.join(", ")}`, { failedGateIds });
  }
  return result.report;
}
