import { describe, expect, it } from "vitest";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import { mulberry32 } from "@shared/portfolio-stress";
import { WEIGHT_BOUNDS } from "@shared/portfolio-presets";
import {
  MAX_DYKSTRA_ITERS,
  maxOverCappedSimplex,
  pinnedShare,
  projectCappedSimplex,
  projectDykstra,
  projectSimplex,
  type Bounds,
} from "@shared/portfolio-projection";

const policy: Bounds = {
  low: ASSET_ORDER.map(() => 0),
  high: [0.5, 0.6, 0.3, 0.2, 0.2, 0.3, 0.15],
};

function check(vector: number[], bounds: Bounds): void {
  const sum = vector.reduce((acc, value) => acc + value, 0);
  expect(Math.abs(sum - 1)).toBeLessThan(1e-10);
  vector.forEach((value, i) => {
    expect(value).toBeGreaterThanOrEqual((bounds.low[i] ?? 0) - 1e-12);
    expect(value).toBeLessThanOrEqual((bounds.high[i] ?? 1) + 1e-12);
  });
}

describe("portfolio-projection: capped simplex", () => {
  it("lands exactly on a box corner when the optimum is w_corporate = 0.30", () => {
    // corporate (index 2) is the only asset above 0.30 mass-wise: the answer must pin it.
    const vector = ASSET_ORDER.map((_, i) => (i === 2 ? 0.9 : 0.02));
    const projected = projectCappedSimplex(vector, policy);
    check(projected, policy);
    expect(projected[2]).toBeCloseTo(0.3, 10);
  });

  it("handles vectors pushed below the lower bound and above the upper bound", () => {
    const vector = ASSET_ORDER.map((_, i) => (i % 2 === 0 ? 1.5 : -0.4));
    check(projectCappedSimplex(vector, policy), policy);
  });

  it("is exact for random vectors, including all-negative ones", () => {
    const random = mulberry32(20261204);
    for (let draw = 0; draw < 50; draw += 1) {
      const vector = ASSET_ORDER.map(() => random() * 2 - 1);
      const projected = projectCappedSimplex(vector, policy);
      check(projected, policy);
      const negative = ASSET_ORDER.map(() => -random());
      check(projectCappedSimplex(negative, policy), policy);
    }
  });

  it("leaves a feasible interior vector almost untouched", () => {
    const interior = [0.1, 0.3, 0.2, 0.1, 0.1, 0.1, 0.1];
    const projected = projectCappedSimplex(interior, policy);
    projected.forEach((value, i) => expect(value).toBeCloseTo(interior[i] ?? 0, 10));
  });

  it("raises the Dykstra iteration cap for the remaining multi-set projections", () => {
    expect(MAX_DYKSTRA_ITERS).toBe(600);
  });
});

describe("portfolio-projection: pinned share (§7.4)", () => {
  it("считает долю классов на границах l_i/u_i", () => {
    const narrow: Bounds = { low: ASSET_ORDER.map(() => 0), high: ASSET_ORDER.map(() => 0.3) };
    expect(pinnedShare(ASSET_ORDER.map(() => 0), narrow)).toBe(1);
    expect(pinnedShare([0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3], narrow)).toBe(1);
    expect(pinnedShare([0.15, 0.15, 0.15, 0.15, 0.15, 0.15, 0.15], narrow)).toBe(0);
  });

  it("притягивает значение в пределах BOUND_TOL, но не дальше", () => {
    const bounds: Bounds = { low: ASSET_ORDER.map(() => 0), high: ASSET_ORDER.map(() => 0.3) };
    const atBoundary = [0.3 - 1e-7, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1];
    const justInside = [0.3 - 1e-5, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1];
    expect(pinnedShare(atBoundary, bounds)).toBeCloseTo(1 / 7, 12);
    expect(pinnedShare(justInside, bounds)).toBe(0);
  });

  it("порог §7.4: 4 из 7 прижатых — угловое решение, 3 из 7 — нет", () => {
    const bounds: Bounds = { low: ASSET_ORDER.map(() => 0), high: ASSET_ORDER.map(() => 0.3) };
    const four = [0, 0, 0, 0, 0.2, 0.2, 0.2];
    const three = [0, 0, 0, 0.2, 0.2, 0.2, 0.2];
    expect(pinnedShare(four, bounds) > 0.5).toBe(true);
    expect(pinnedShare(three, bounds) > 0.5).toBe(false);
  });

  it("maxOverCappedSimplex finds exact box-simplex optimum and returns 0 when empty", () => {
    const mu = [0.10, 0.10, 0.10, 0.10, 0.10, 0.25, 0.10];
    const weightsPolicy = {
      low: ASSET_ORDER.map((id) => WEIGHT_BOUNDS[id].low),
      high: ASSET_ORDER.map((id) => WEIGHT_BOUNDS[id].high),
    };
    const opt = maxOverCappedSimplex(mu, weightsPolicy);
    expect(opt).toBeCloseTo(0.145, 10);
    expect(opt).toBeLessThan(0.25);

    expect(maxOverCappedSimplex(mu, { low: ASSET_ORDER.map(() => 0.5), high: ASSET_ORDER.map(() => 1) })).toBe(0);
    expect(maxOverCappedSimplex(mu, { low: ASSET_ORDER.map(() => 0), high: ASSET_ORDER.map(() => 0.1) })).toBe(0);
  });
});

describe("portfolio-optimizer: Dykstra projection", () => {
  it("enforces simplex and box without collapsing the vector", () => {
    const bounds: Bounds = {
      low: ASSET_ORDER.map(() => 0.02),
      high: ASSET_ORDER.map(() => 0.4),
    };
    const start = ASSET_ORDER.map((_, i) => (i === 0 ? 2 : -0.5));
    const { vector: projected, converged } = projectDykstra(start, [
      projectSimplex,
      (v) => v.map((value, i) => Math.min(bounds.high[i]!, Math.max(bounds.low[i]!, value))),
    ]);
    expect(converged).toBe(true);
    expect(projected.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    projected.forEach((value, i) => {
      expect(value).toBeGreaterThanOrEqual(bounds.low[i]! - 1e-9);
      expect(value).toBeLessThanOrEqual(bounds.high[i]! + 1e-9);
    });
    expect(MAX_DYKSTRA_ITERS).toBe(600);
  });

  it("reports converged = false when the convex sets do not intersect", () => {
    const infeasible: Bounds = {
      low: ASSET_ORDER.map(() => 0.6),
      high: ASSET_ORDER.map(() => 1),
    };
    const { converged } = projectDykstra(ASSET_ORDER.map(() => 0.5), [
      projectSimplex,
      (v) => v.map((value, i) => Math.min(infeasible.high[i]!, Math.max(infeasible.low[i]!, value))),
    ]);
    expect(converged).toBe(false);
  });
});

