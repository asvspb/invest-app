import { describe, expect, it } from "vitest";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import type { AssetClassId } from "@shared/advisor-types";
import {
  buildStressCovariance,
  computeEulerRiskBudget,
  ledoitWolfShrinkage,
} from "@shared/portfolio-stats";
import type { Weights } from "@shared/portfolio-types";

const zeroWeights = (): Weights => ({
  money_market: 0,
  ofz_pd_ladder: 0,
  corporate_bonds: 0,
  replacement_bonds: 0,
  gold: 0,
  index_equities: 0,
  bank_deposits: 0,
});

const equalWeights = (): Weights => {
  const weights = zeroWeights();
  for (const id of ASSET_ORDER) weights[id] = 1 / ASSET_ORDER.length;
  return weights;
};

const durations = Object.fromEntries(
  ASSET_ORDER.map((id) => [id, 2]),
) as Record<AssetClassId, number>;

function quadraticForm(weights: Weights, sigma: number[][]): number {
  let total = 0;
  for (let i = 0; i < ASSET_ORDER.length; i += 1) {
    for (let j = 0; j < ASSET_ORDER.length; j += 1) {
      total += (weights[ASSET_ORDER[i]!] ?? 0) * (weights[ASSET_ORDER[j]!] ?? 0)
        * (sigma[i]?.[j] ?? 0);
    }
  }
  return total;
}

function deterministicReturns(rows: number, columns: number): number[][] {
  return Array.from({ length: rows }, (_, t) => Array.from(
    { length: columns },
    (_, j) => 0.004 * Math.sin((t + 1) * (j + 1) * 0.13)
      + 0.002 * Math.cos((t + 2) * (j + 1) * 0.07),
  ));
}

function stressRows(crisisDays: number, totalRows = 100): number[][] {
  return Array.from({ length: totalRows }, (_, t) => {
    const crisis = t < crisisDays;
    return Array.from({ length: ASSET_ORDER.length }, (_, j) => {
      const sinus = 0.002 * Math.sin((t + 1) * (j + 1));
      if (j === 5) return crisis ? -0.03 + sinus : 0.001 + sinus;
      return crisis ? -0.01 * (j + 1) / ASSET_ORDER.length + sinus : sinus;
    });
  });
}

describe("portfolio-stats: Ledoit–Wolf", () => {
  it("produces a symmetric positive-definite matrix and a delta in [0, 1]", () => {
    const result = ledoitWolfShrinkage(deterministicReturns(120, ASSET_ORDER.length));
    expect(result.shrinkageDelta).toBeGreaterThanOrEqual(0);
    expect(result.shrinkageDelta).toBeLessThanOrEqual(1);
    for (let i = 0; i < ASSET_ORDER.length; i += 1) {
      for (let j = 0; j < ASSET_ORDER.length; j += 1) {
        expect(result.ledoitWolf[i]?.[j]).toBeCloseTo(
          result.ledoitWolf[j]?.[i] ?? 0,
          12,
        );
      }
    }
    expect(quadraticForm(equalWeights(), result.ledoitWolf)).toBeGreaterThan(0);
  });
});

describe("portfolio-stats: Euler risk budget", () => {
  it("normalizes both volatility and CVaR contributions to one", () => {
    const vols = [0.01, 0.06, 0.07, 0.08, 0.15, 0.24, 0.005];
    const sigma = vols.map((vi, i) => vols.map(
      (vj, j) => (i === j ? vi * vj : 0.2 * vi * vj),
    ));
    const report = computeEulerRiskBudget(
      equalWeights(),
      sigma,
      deterministicReturns(250, ASSET_ORDER.length),
      durations,
    );
    const volSum = ASSET_ORDER.reduce((sum, id) => sum + report.rcVol[id], 0);
    const cvarSum = ASSET_ORDER.reduce((sum, id) => sum + report.rcCvar[id], 0);
    expect(volSum).toBeCloseTo(1, 10);
    expect(cvarSum).toBeCloseTo(1, 10);
  });

  it("shows that 40 % equities carry more than 75 % of volatility", () => {
    const sigma = Array.from({ length: ASSET_ORDER.length }, () => (
      new Array<number>(ASSET_ORDER.length).fill(0)
    ));
    const ofz = ASSET_ORDER.indexOf("ofz_pd_ladder");
    const equity = ASSET_ORDER.indexOf("index_equities");
    const volOfz = 0.062;
    const volEquity = 0.244;
    sigma[ofz]![ofz] = volOfz ** 2;
    sigma[equity]![equity] = volEquity ** 2;
    sigma[ofz]![equity] = 0.2 * volOfz * volEquity;
    sigma[equity]![ofz] = sigma[ofz]![equity]!;

    const weights = zeroWeights();
    weights.ofz_pd_ladder = 0.6;
    weights.index_equities = 0.4;
    const report = computeEulerRiskBudget(weights, sigma, [], durations);
    expect(report.rcVol.index_equities).toBeGreaterThan(0.75);
  });
});

describe("portfolio-stats: stress covariance", () => {
  it("uses the empirical mode when at least 30 crisis days exist", () => {
    const rows = stressRows(60, 400);
    const lw = ledoitWolfShrinkage(rows);
    const stress = buildStressCovariance(lw.ledoitWolf, rows);
    expect(stress.mode).toBe("empirical");
    expect(stress.crisisDays).toBeGreaterThanOrEqual(30);
    expect(stress.stress.length).toBe(ASSET_ORDER.length);
    expect(stress.stress[0]?.[1]).toBeCloseTo(stress.stress[1]?.[0] ?? 0, 12);
  });

  it("uses the explicit parametric fallback below 30 crisis days", () => {
    const rows = stressRows(10);
    const lw = ledoitWolfShrinkage(rows);
    const stress = buildStressCovariance(lw.ledoitWolf, rows, {
      parametricLift: 0.3,
      parametricVolMultiplier: 1.5,
    });
    expect(stress.mode).toBe("parametric_fallback");
    expect(stress.crisisDays).toBeLessThan(30);
  });
});
